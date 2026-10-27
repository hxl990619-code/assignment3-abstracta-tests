"""Offline regression tests with synthetic prices; no live site result is claimed."""
import contextlib
from decimal import Decimal
import hashlib
import io
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import Case, CheckFailure, FixtureError, fixture, money, current_price, require
from member_a import assert_missing_product, assert_same_products
from member_b import assert_cart, cart_rows
from run_tests import all_cases, capture_evidence, execute_case, freeze_sources, main, reserve_output


def row(quantity=2, price='170.00', line='340.00', product_id='41'):
    return {'product_id': product_id, 'name': 'iMac', 'model': 'Product 14',
            'quantity': quantity, 'unit_price': price, 'line_total': line}


def cart(cart_row=None):
    return {'cart_rows': [cart_row or row()],
            'totals': [{'label': 'Sub-Total', 'amount': '280.00'},
                       {'label': 'Eco Tax (-2.00)', 'amount': '4.00'},
                       {'label': 'VAT (20%)', 'amount': '56.00'},
                       {'label': 'Total', 'amount': '340.00'}],
            'cart_summary': 'Shopping Cart'}


def products(ids=('41', '42'), prices=('170.00', '170.00'), complete=True):
    return {'products': [{'product_id': pid, 'name': 'Same title', 'unit_price': price}
                         for pid, price in zip(ids, prices)],
            'page_range': [1, 2, 2 if complete else 20], 'pagination': []}


class MoneyTests(unittest.TestCase):
    def test_valid_grouped_ungrouped_and_negative(self):
        for text, expected in [(' $1,202.00 ', '1202.00'), ('$1202.00', '1202.00'),
                               ('$0.00', '0.00'), ('-$10.25', '-10.25')]:
            with self.subTest(text=text):
                self.assertEqual(money(text), Decimal(expected))

    def test_current_price_excludes_standard_opencart_ex_tax_line(self):
        self.assertEqual(current_price('  $123.20\n Ex Tax: $101.00 '), Decimal('123.20'))
        self.assertEqual(current_price('$602.00 Ex Tax: $500.00'), Decimal('602.00'))

    def test_current_price_does_not_silently_pick_one_of_two_prices(self):
        with self.assertRaises(ValueError):
            current_price('$122.00 $134.00')

    def test_rejects_malformed_and_combined_price_values(self):
        for text in ('$1,20.00', '$1.2', '170.00', '$170.00 $140.00', '$NaN', '$-2.00'):
            with self.subTest(text=text), self.assertRaises(ValueError):
                money(text)


class CartOracleTests(unittest.TestCase):
    def test_cart_parser_uses_anchor_name_and_retains_stock_warning(self):
        # Regress the captured iPhone *** cell: the fixture name is iPhone,
        # while the warning remains an observation rather than being discarded.
        modules = {name: types.ModuleType(name) for name in
                   ['selenium', 'selenium.webdriver', 'selenium.webdriver.common',
                    'selenium.webdriver.common.by']}
        modules['selenium.webdriver.common.by'].By = types.SimpleNamespace(
            CSS_SELECTOR='css selector', XPATH='xpath', TAG_NAME='tag name')
        quantity, row_element, link, driver = Mock(), Mock(), Mock(), Mock()
        quantity.is_displayed.return_value = True
        quantity.get_attribute.return_value = '1'
        quantity.find_element.return_value = row_element
        cells = [Mock() for _ in range(6)]
        cells[1].text = 'iPhone ***'
        cells[1].find_element.return_value = link
        link.text = 'iPhone'
        link.get_attribute.return_value = 'https://opencart.abstracta.us/index.php?route=product/product&product_id=40'
        cells[2].text = 'product 11'
        cells[4].text = '$123.20'
        cells[5].text = '$123.20'
        row_element.find_elements.return_value = cells
        driver.find_elements.return_value = [quantity]
        with patch.dict(sys.modules, modules):
            rows = cart_rows(driver)
        self.assertEqual(rows[0]['name'], 'iPhone')
        self.assertEqual(rows[0]['product_id'], '40')
        self.assertEqual(rows[0]['product_cell_text'], 'iPhone ***')
        self.assertTrue(rows[0]['stock_warning_marker'])

    def test_tax_inclusive_row_prices_and_tax_exclusive_subtotal(self):
        observed = cart()
        assert_cart(observed, {'iMac': 2}, {'after': observed})

    def test_compensating_unit_price_change_is_detected(self):
        # Both old and new row arithmetic is valid, but the new unit price is wrong.
        before = cart(row(quantity=1, price='340.00', line='340.00'))
        after = cart()
        with self.assertRaisesRegex(CheckFailure, 'unit price changed') as failure:
            assert_cart(after, {'iMac': 2}, {'before': before, 'after': after}, baseline=before)
        self.assertEqual(failure.exception.actual['after']['cart_rows'][0]['unit_price'], '170.00')

    def test_changed_product_identity_is_detected_even_when_name_matches(self):
        after = cart(row(product_id='99'))
        with self.assertRaisesRegex(CheckFailure, 'identity'):
            assert_cart(after, {'iMac': 2}, {'after': after}, baseline=cart())

    def test_wrong_fixture_product_id_fails_even_before_any_update(self):
        observed = cart()
        observed['cart_rows'][0]['name'] = 'iPhone'
        # ID41 belongs to iMac, despite this deliberately mislabeled row.
        with self.assertRaisesRegex(CheckFailure, 'identity does not match'):
            assert_cart(observed, {'iPhone': 2}, observed)

    def test_mismatched_line_total_is_detected(self):
        observed = cart(row(line='339.99'))
        with self.assertRaisesRegex(CheckFailure, 'multiplied'):
            assert_cart(observed, {'iMac': 2}, observed)

    def test_mismatched_summary_total_is_detected(self):
        observed = cart()
        observed['totals'][-1]['amount'] = '341.00'
        with self.assertRaisesRegex(CheckFailure, 'sum of displayed gross'):
            assert_cart(observed, {'iMac': 2}, observed)

    def test_mismatched_tax_component_is_detected(self):
        observed = cart()
        observed['totals'][2]['amount'] = '55.00'
        with self.assertRaisesRegex(CheckFailure, 'taxes/adjustments'):
            assert_cart(observed, {'iMac': 2}, observed)

    def test_empty_rows_require_explicit_empty_message(self):
        observed = {'cart_rows': [], 'totals': [], 'cart_summary': 'Shopping Cart'}
        with self.assertRaisesRegex(CheckFailure, 'empty-cart message'):
            assert_cart(observed, {}, observed)
        observed['cart_summary'] += ' Your shopping cart is empty!'
        assert_cart(observed, {}, observed)


class MissingProductOracleTests(unittest.TestCase):
    def test_both_heading_and_independent_body_message_are_required(self):
        actual = {'heading': 'Product not found!', 'body_message': '',
                  'visible_primary_purchase_controls': 0}
        with self.assertRaisesRegex(CheckFailure, 'separate product-not-found body message'):
            assert_missing_product(actual)
        self.assertFalse(actual['not_found_message'])
        empty_heading = {'heading': '', 'body_message': 'Product not found!',
                         'visible_primary_purchase_controls': 0}
        with self.assertRaisesRegex(CheckFailure, 'Misleading main error heading'):
            assert_missing_product(empty_heading)

    def test_explicit_cannot_be_found_heading_is_also_a_missing_state(self):
        actual = {'heading': 'The page you requested cannot be found!',
                  'body_message': 'The page you requested cannot be found!',
                  'visible_primary_purchase_controls': 0}
        assert_missing_product(actual)

    def test_independent_heading_and_body_messages_pass(self):
        actual = {'heading': 'Product not found!', 'body_message': 'Product not found!',
                  'visible_primary_purchase_controls': 0}
        assert_missing_product(actual)
        self.assertTrue(actual['not_found_message'])


class SortingOracleTests(unittest.TestCase):
    def test_equal_names_do_not_mask_lost_product_id(self):
        before = products()
        after = products(ids=('41', '41'))
        with self.assertRaisesRegex(CheckFailure, 'ID multiset'):
            assert_same_products(before, after, {'before': before, 'after': after})

    def test_preserves_price_identity_pairing(self):
        before = products(prices=('170.00', '180.00'))
        after = products(prices=('180.00', '170.00'))
        with self.assertRaisesRegex(CheckFailure, 'current price'):
            assert_same_products(before, after, {'before': before, 'after': after})

    def test_pure_reorder_is_allowed(self):
        actual = {}
        assert_same_products(products(), products(ids=('42', '41')), actual)
        self.assertTrue(actual['product_set_check'].startswith('CHECKED'))

    def test_does_not_compare_membership_across_incomplete_first_pages(self):
        actual = {}
        assert_same_products(products(complete=False), products(ids=('50', '51'), complete=False), actual)
        self.assertTrue(actual['product_set_check'].startswith('NOT_CHECKED'))


class EvidenceRunnerTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.out = Path(self.temporary.name)
        self.driver = Mock()
        self.driver.capabilities = {'browserVersion': 'offline-mock', 'chrome': {}}
        self.driver.current_url = 'https://example.invalid/offline'
        self.driver.title = 'offline'
        self.driver.page_source = '<html>offline fixture</html>'
        self.driver.find_element.return_value.text = 'offline fixture'
        self.driver.execute_script.return_value = {'width': 1440, 'height': 1100}
        def save(path):
            Path(path).write_bytes(b'offline-test-artifact-not-a-real-png')
            return True
        self.driver.save_screenshot.side_effect = save

    def case(self, run):
        return Case('TC99-S1', 'F99', 'A', 'Offline regression fixture', '', '', [], run)

    def test_oracle_failure_keeps_actual_and_still_captures_evidence(self):
        observed = {'quantity': 3, 'price': '170.00'}
        def run(_):
            require(False, 'quantity mismatch', observed)
        result = execute_case(self.case(run), self.out, lambda: self.driver)
        self.assertEqual(result['status'], 'FAIL')
        self.assertEqual(result['failure_phase'], 'oracle')
        self.assertEqual(result['actual'], observed)
        self.assertTrue(result['evidence_complete'])
        self.assertEqual(set(result['artifacts']), {'txt', 'html', 'png'})
        self.driver.quit.assert_called_once()

    def test_fixture_failure_is_error_and_preserves_cause_observations(self):
        def run(_):
            actual = {'stage': 'before-update'}
            with fixture('cart setup', actual):
                require(False, 'wrong cart contents', {'cart_rows': ['unexpected']})
        result = execute_case(self.case(run), self.out, lambda: self.driver)
        self.assertEqual(result['status'], 'ERROR')
        self.assertEqual(result['failure_phase'], 'fixture')
        self.assertEqual(result['actual']['fixture_failure'], {'cart_rows': ['unexpected']})

    def test_browser_start_failure_does_not_create_spurious_cleanup_error(self):
        def unavailable():
            raise RuntimeError('browser unavailable')
        result = execute_case(self.case(lambda _: {}), self.out, unavailable)
        self.assertEqual(result['status'], 'ERROR')
        self.assertEqual(result['failure_phase'], 'browser_setup')
        self.assertFalse(result['evidence_complete'])
        self.assertNotIn('cleanup_error', result)

    def test_one_artifact_failure_does_not_prevent_remaining_artifacts(self):
        self.driver.find_element.side_effect = RuntimeError('body unavailable')
        result = {}
        capture_evidence(self.driver, self.out, 'TC99-S1', result)
        self.assertFalse(result['evidence_complete'])
        self.assertIn('txt', result['evidence_errors'])
        self.assertEqual(set(result['artifacts']), {'html', 'png'})

    def test_existing_output_directory_is_rejected_without_modifying_evidence(self):
        sentinel = self.out / 'results.json'
        sentinel.write_text('keep this evidence')
        with self.assertRaises(FileExistsError):
            reserve_output(str(self.out))
        self.assertEqual(sentinel.read_text(), 'keep this evidence')

    def test_frozen_manifest_identifies_exact_readonly_source_copy(self):
        source = self.out / 'source'
        source.mkdir()
        (source / 'example.py').write_text('print("fixture")\n')
        output = self.out / 'run'
        output.mkdir()
        reference = freeze_sources(output, source)
        snapshot = output / 'source_snapshot' / 'example.py'
        manifest = output / reference['path']
        self.assertEqual(snapshot.read_bytes(), (source / 'example.py').read_bytes())
        self.assertEqual(reference['sha256'], hashlib.sha256(manifest.read_bytes()).hexdigest())
        self.assertFalse(snapshot.stat().st_mode & stat.S_IWUSR)
        self.assertFalse(manifest.stat().st_mode & stat.S_IWUSR)
        # Restore owner write permissions so Windows cleanup also works.
        snapshot.chmod(0o644)
        manifest.chmod(0o644)

    def test_list_preserves_baseline_ids_without_site_or_selenium_packages(self):
        expected = [f'TC{case:02d}-S{scenario}' for case in range(1, 7) for scenario in range(1, 4)]
        self.assertEqual([case.id for case in all_cases()], expected)
        output = subprocess.run([sys.executable, '-S', str(Path(__file__).resolve().parents[1] / 'run_tests.py'), '--list'],
                                capture_output=True, text=True, check=True)
        self.assertEqual([line.split()[0] for line in output.stdout.splitlines()], expected)

    def test_member_selection_and_invalid_selection(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(main(['--member', 'B', '--only', 'TC05-S3', '--list']), 0)
        self.assertEqual(output.getvalue().split()[0], 'TC05-S3')
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as error:
            main(['--member', 'A', '--only', 'TC05-S3', '--list'])
        self.assertEqual(error.exception.code, 2)


if __name__ == '__main__':
    unittest.main(verbosity=2)
