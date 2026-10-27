# Abstracta Selenium: online execution package

Target: https://opencart.abstracta.us/

This package contains the original 18 Selenium scenarios in `common.py`, `member_a.py`, `member_b.py` and `run_tests.py`. Their source bytes and assertions are unchanged. It contains no previous screenshots, reports, recorded website results or browser profiles. Preparing this package does not mean that a live run has completed.

## GitHub 在线运行

1. 将本目录内所有文件上传到你有权限的GitHub仓库根目录；`.github/workflows/selenium.yml`也必须保留。不要只上传ZIP文件。
2. 将workflow提交到仓库默认分支，并确保仓库允许使用GitHub Actions。
3. 打开仓库的 **Actions → Abstracta Selenium - 18 live scenarios → Run workflow**，选择要测试的分支，点击 **Run workflow**。
4. 等待运行结束。任务使用GitHub的Ubuntu 24.04环境、Python 3.12和headless Chrome，运行18项场景；不需要ScraperAPI或API key。
5. 在该次运行页面的 **Artifacts** 下载 `abstracta-live-运行编号-尝试编号`。其中 `results/live-.../results.json` 是此次网站结果，旁边包含逐项JSON、PNG截图、HTML、页面文本及源码快照；`logs/`保存依赖安装、28项离线自检、浏览器版本和Selenium运行输出。GitHub各Action自身的日志也可在该次运行页面查看。

## 读取结果

- `PASS`：该场景的检查通过。
- `FAIL`：网站实际表现未满足该场景的断言。
- `ERROR`：浏览器、网站加载、测试数据或运行过程出错，不能作为功能通过的证据。
- 退出码 `0`：18项全部通过且证据完整；`1`：存在FAIL、ERROR、证据缺失或清理异常；`2`：命令参数、依赖或输出目录配置有误。

workflow保留原测试退出码。即使测试FAIL/ERROR，仍尝试上传此次结果和日志；网站不可达、步骤超时、手动取消或云服务异常可能造成部分结果或上传缺失。单个实时测试步骤最多17分钟，整个任务最多20分钟。Artifacts保留14天，请及时下载。

28项离线自检使用合成数据和mock，仅检查测试代码逻辑，不代表18项网站测试通过。`tests/test_archived_dom.py`保留原文件，但不在workflow执行；它依赖本包未包含的旧HTML归档，单独运行时相应6项会跳过。原报告中的历史统计不能当作此次云端执行结果。

## Local run

```text
python -m venv .venv
# macOS/Linux:
source .venv/bin/activate
# Windows PowerShell instead:
# .venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m unittest discover -s tests -p test_offline.py -v
python run_tests.py --member all
```

Install Google Chrome first. The default run is headless. A new output directory is created under `results/`; `--headed` displays the browser. Each scenario uses a fresh WebDriver session. Do not add an existing personal Chrome profile.

## Workflow references

- [GitHub manual workflow instructions](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
- [Checkout v7.0.1](https://github.com/actions/checkout/releases/tag/v7.0.1)
- [Setup Python v7.1.0](https://github.com/actions/setup-python/releases/tag/v7.1.0)
- [Upload Artifact v7.0.2](https://github.com/actions/upload-artifact/releases/tag/v7.0.2)
- [Ubuntu 24.04 runner image](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md)

Workflow action versions were checked against these official sources on 27 October 2026. Actual browser and driver versions are recorded by each live run. Package validation and copied-source hashes are recorded separately from live website results.
