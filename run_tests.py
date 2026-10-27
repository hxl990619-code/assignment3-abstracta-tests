"""Run isolated UI scenarios and preserve versioned, attributable evidence.

Examples: python run_tests.py --list
          python run_tests.py --member A
          python run_tests.py --only TC05-S3 --output results/retest-01
Exit status: 0 all passed with complete evidence; 1 FAIL/ERROR/incomplete evidence;
2 invalid CLI selection, missing Selenium, or output setup failure.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import importlib.metadata
import importlib.util
import json
import os
from pathlib import Path
import platform
import shutil
import sys
import time
import traceback
import uuid

from common import BASE_URL, CheckFailure, FixtureError, TIMEOUT


def local_time():
    from zoneinfo import ZoneInfo
    return datetime.now(ZoneInfo('Australia/Sydney')).isoformat(timespec='seconds')


def all_cases():
    from member_a import CASES as a_cases
    from member_b import CASES as b_cases
    cases = sorted(a_cases + b_cases, key=lambda c: c.id)
    if len({c.id for c in cases}) != len(cases):
        raise ValueError('Duplicate scenario IDs')
    return cases


def reserve_output(requested=None):
    """Atomically reserve a new directory; existing evidence is never replaced."""
    if requested:
        out = Path(requested).resolve()
    else:
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        out = (Path('results') / f'run-{stamp}-{uuid.uuid4().hex[:8]}').resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.mkdir(exist_ok=False)
    return out


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def freeze_sources(out, source_root=None):
    """Copy the exact reviewed source, then make snapshots/manifest read-only.

    SHA-256 supports later integrity verification; this is an attributable local
    snapshot, not a signed or tamper-proof artifact.
    """
    source_root = Path(source_root or __file__).resolve()
    if source_root.is_file():
        source_root = source_root.parent
    files = sorted(set(source_root.glob('*.py')) | set(source_root.glob('*.md'))
                   | set(source_root.glob('requirements.txt')) | set(source_root.glob('tests/*.py')))
    entries = []
    for source in files:
        relative = source.relative_to(source_root)
        destination = out / 'source_snapshot' / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)
        destination.chmod(0o444)
        entries.append({'path': relative.as_posix(), 'bytes': destination.stat().st_size,
                        'sha256': sha256(destination)})
    manifest = {'format_version': 1, 'algorithm': 'SHA-256',
                'created_at_sydney': local_time(), 'files': entries,
                'note': 'Read-only local snapshots; hashes permit integrity checks, not cryptographic proof of execution.'}
    manifest_path = out / 'source_manifest.json'
    with manifest_path.open('x', encoding='utf-8') as handle:
        json.dump(manifest, handle, ensure_ascii=False, indent=2)
    manifest_path.chmod(0o444)
    return {'path': manifest_path.name, 'sha256': sha256(manifest_path),
            'snapshot_directory': 'source_snapshot'}


def atomic_json(path, value):
    temporary = path.with_name('.' + path.name + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    os.replace(temporary, path)


def create_chrome(headed):
    from selenium import webdriver
    from selenium.webdriver.chrome.service import Service
    options = webdriver.ChromeOptions()
    if not headed:
        options.add_argument('--headless=new')
    options.add_argument('--window-size=1440,1100')
    executable = os.environ.get('CHROMEDRIVER')
    service = Service(executable_path=executable) if executable else Service()
    driver = webdriver.Chrome(service=service, options=options)
    return driver


def capture_evidence(driver, out, case_id, result):
    """Attempt artifacts independently so one failed capture does not hide others."""
    errors = {}
    artifacts = {}
    for field, read in [('final_url', lambda: driver.current_url), ('page_title', lambda: driver.title)]:
        try:
            result[field] = read()
        except Exception as exc:
            errors[field] = f'{type(exc).__name__}: {exc}'
    for extension, read in [('txt', lambda: driver.find_element('tag name', 'body').text),
                            ('html', lambda: driver.page_source)]:
        try:
            path = out / f'{case_id}.{extension}'
            path.write_text(read(), encoding='utf-8')
            artifacts[extension] = {'path': path.name, 'sha256': sha256(path)}
        except Exception as exc:
            errors[extension] = f'{type(exc).__name__}: {exc}'
    try:
        path = out / f'{case_id}.png'
        if not driver.save_screenshot(str(path)):
            raise RuntimeError('WebDriver returned false while saving screenshot')
        artifacts['png'] = {'path': path.name, 'sha256': sha256(path)}
        result['screenshot'] = path.name
    except Exception as exc:
        errors['png'] = f'{type(exc).__name__}: {exc}'
    result['artifacts'] = artifacts
    result['evidence_complete'] = not errors
    if errors:
        result['evidence_errors'] = errors


def execute_case(case, out, driver_factory):
    """Separate a measured oracle failure from a blocked fixture/execution error."""
    result = {key: getattr(case, key) for key in
              ['id', 'function_id', 'member', 'title', 'inputs', 'expected', 'steps']}
    result['started_at_sydney'] = local_time()
    result['actual'] = {}
    started = time.monotonic()
    driver = None
    phase = 'browser_setup'
    try:
        driver = driver_factory()
        driver.set_page_load_timeout(60)
        driver.implicitly_wait(0)
        result['browser_environment'] = {
            'browser': driver.capabilities.get('browserVersion'),
            'chromedriver': driver.capabilities.get('chrome', {}).get('chromedriverVersion'),
            'viewport': driver.execute_script('return {width:innerWidth,height:innerHeight,devicePixelRatio:devicePixelRatio}')}
        phase = 'scenario_execution'
        result['actual'] = case.run(driver)
        result['status'] = 'PASS'
    except FixtureError as exc:
        result.update(status='ERROR', failure_phase='fixture', actual=exc.actual,
                      error=f'{type(exc).__name__}: {exc}', traceback=traceback.format_exc())
    except CheckFailure as exc:
        result.update(status='FAIL', failure_phase='oracle', actual=exc.actual,
                      error=str(exc), traceback=traceback.format_exc())
    except AssertionError as exc:
        result.update(status='FAIL' if phase == 'scenario_execution' else 'ERROR',
                      failure_phase=phase, error=str(exc), traceback=traceback.format_exc())
    except Exception as exc:
        result.update(status='ERROR', failure_phase=phase,
                      error=f'{type(exc).__name__}: {exc}', traceback=traceback.format_exc())
    finally:
        if driver is not None:
            capture_evidence(driver, out, case.id, result)
            try:
                driver.quit()
            except Exception as exc:
                result['cleanup_error'] = f'{type(exc).__name__}: {exc}'
        else:
            result['evidence_complete'] = False
            result['evidence_errors'] = {'browser': 'Browser unavailable; no screenshot, HTML or visible text was captured.'}
    result['finished_at_sydney'] = local_time()
    result['duration_seconds'] = round(time.monotonic() - started, 2)
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--member', choices=['A', 'B', 'all'], default='all')
    parser.add_argument('--only', help='One scenario ID, e.g. TC01-S1')
    parser.add_argument('--output', help='A NEW output directory; any existing path is rejected')
    parser.add_argument('--headed', action='store_true')
    parser.add_argument('--list', action='store_true', help='List selected scenario IDs without browser/dependencies/network/output creation')
    args = parser.parse_args(argv)
    cases = [case for case in all_cases() if args.member in ('all', case.member)
             and (not args.only or args.only == case.id)]
    if not cases:
        parser.error('No matching scenarios')
    if args.list:
        for case in cases:
            print(f'{case.id}\t{case.member}\t{case.function_id}\t{case.title}')
        return 0
    if importlib.util.find_spec('selenium') is None:
        parser.error('Selenium is not installed. Install requirements.txt; --list and offline tests need no Selenium.')
    try:
        out = reserve_output(args.output)
        source_reference = freeze_sources(out)
    except (OSError, ValueError) as exc:
        parser.error(f'Cannot reserve a new output directory or source snapshot: {exc}')
    report = {'format_version': 2, 'run_id': out.name, 'base_url': BASE_URL,
              'execution_method': 'Selenium WebDriver Chrome; this run only',
              'started_at_sydney': local_time(), 'source_manifest': source_reference,
              'selected_scenario_ids': [case.id for case in cases],
              'environment': {'os': platform.platform(), 'architecture': platform.machine(),
                              'python': platform.python_version(),
                              'selenium': importlib.metadata.version('selenium'),
                              'headless': not args.headed, 'requested_window_size': '1440x1100',
                              'explicit_wait_seconds': TIMEOUT, 'implicit_wait_seconds': 0,
                              'page_load_timeout_seconds': 60, 'time_zone': 'Australia/Sydney'},
              'scenarios': []}
    atomic_json(out / 'results.json', report)
    print(f'Evidence directory: {out}', flush=True)
    for case in cases:
        print(f'RUN {case.id} {case.title}', flush=True)
        result = execute_case(case, out, lambda: create_chrome(args.headed))
        atomic_json(out / f'{case.id}.json', result)
        report['scenarios'].append(result)
        report['counts'] = {status: sum(r['status'] == status for r in report['scenarios'])
                            for status in ('PASS', 'FAIL', 'ERROR')}
        report['incomplete_evidence_count'] = sum(not r['evidence_complete'] for r in report['scenarios'])
        report['cleanup_error_count'] = sum('cleanup_error' in r for r in report['scenarios'])
        report['finished_at_sydney'] = local_time()
        atomic_json(out / 'results.json', report)
        print(f"{result['status']} {case.id} ({result['duration_seconds']}s) {result.get('error', '')[:300]}", flush=True)
    print(json.dumps(report['counts']), flush=True)
    return 0 if (all(r['status'] == 'PASS' for r in report['scenarios'])
                 and not report['incomplete_evidence_count'] and not report['cleanup_error_count']) else 1


if __name__ == '__main__':
    raise SystemExit(main())
