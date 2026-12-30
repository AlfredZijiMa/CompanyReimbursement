# FACET · 棱光珠宝

**基于 Flask、React 和 SQLite 的双语费用报销系统。** 从提交收据到审批、付款和生成周报，使用不同的演示账号即可体验完整流程。界面支持英文和繁体中文。

[English](README.md) · [工程说明](docs/engineering.md) · [使用手册](frontend/public/assets/user-manual.html) · [MIT 许可证](LICENSE)

## 棱光助手 · AI 报销聊天机器人

**「待付總額是多少？如何計算？」** 在这组演示数据中，主管可查看 13 张报销单。助手算出待付金额为 **HKD 3,937.50**，展开来源即可核对部分付款的计算规则。

[![繁体中文报销分析页及右侧的棱光助手，显示待付总额、计算方式和政策来源](docs/images/assistant-zh.png)](docs/images/assistant-zh.png)

DeepSeek 解析问题，应用根据当前账号的权限和已套用的分析筛选条件，在本机计算金额。

[查看大图](docs/images/assistant-zh.png) · [英文示例：最高金额及按类别和状态分组的分布图](docs/images/assistant-en.png)

### 免密钥体验助手

完成[本地安装](#本地运行)后，激活项目虚拟环境，在项目根目录运行 `python -m scripts.assistant_demo`。打开[本地演示](http://127.0.0.1:5085/login)，使用 `demo_director` 和终端提示的临时密码文件登录。此模式使用独立的临时数据库。按 Ctrl+C 停止服务。

登录任意账号，点击右下角的 **詢問棱光助手** 按钮即可展开右侧助手。可以新建、查看或删除自己的对话，点击右上角箭头收起。助手仅显示该账号有权访问的数据。

以主管身份打开报销分析，切换到「繁體中文」，选择「待付總額是多少？如何計算？」并按「查詢」。展开政策来源，再选择 Commuting 并套用筛选，比较金额。

常规应用默认关闭助手。在项目根目录的私有 `.env` 中设置 `FACET_RAG_MODE=fixture` 即可使用离线示例。如需自由提问，请设置 `FACET_RAG_MODE=deepseek` 并填写 `DEEPSEEK_API_KEY`。修改后重启服务。问题会发送至 DeepSeek，请只使用虚构数据。详见[配置说明](docs/engineering.md#analytics-assistant)。

## 主要功能

- **申请人**可保存草稿、把同一张收据关联到多笔费用、填写汇率、预览差旅限额、打印报销摘要、撤回申请、修改退回的报销单和归档已付款单据。
- **审批人**可核对费用明细和凭证，审批或退回申请，并查看每次审批的记录。不同费用类型可以指定不同的首位审核人。
- **会计和付款人员**可复核金额、处理调整、按指定币种登记付款，打印签收表和周报。
- **管理员**可管理账号、主管关系、公司、权限、审批流程和付款分工，查询单号登记册和操作记录。

公司、部门、账号、费用、收据和汇率均为虚构数据。付款操作只更新本机演示记录，不会执行转账。

![繁体中文界面中的审核与审批列表](docs/images/review-zh.png)

## 免安装体验

下载 [standalone.html](docs/standalone.html) 后直接用浏览器打开，通过 **Explore as** 切换角色。这个独立文件使用简化的审批流程和单独的示例编号，数据只保存在当前浏览器。体验公司编号、凭证校验、多币种结算和账号权限时，请运行下方的完整应用。聊天助手需要运行 Flask 服务。

## 本地运行

安装 **Python 3.13** 和包含 npm 的 **Node.js 24**，在项目根目录运行

```sh
python app.py --setup
```

首次运行会创建 `.venv`、安装依赖、编译前端并启动 Waitress。系统在本地创建 10 个账号、13 张报销单和 13 张配套收据。再次启动会保留你的修改。

![棱光珠宝报销系统登录页](docs/images/sign-in.jpg)

Windows 下可用 `.\.venv\Scripts\python.exe app.py` 重新启动。macOS 或 Linux 下使用 `.venv/bin/python app.py`。在 PyCharm 中选择项目虚拟环境并运行 [app.py](app.py) 即可。

打开[登录页](http://127.0.0.1:5000/login)，点击右上角的“繁體中文”，默认账号为“申請人”。点击用户名旁的“示範角色”可切换账号，角色按钮只填写用户名。在运行服务的电脑上另开一个终端，读取 `demo_requester` 的初始密码。

```powershell
Get-Content .\instance\facet\demo-password.txt
```

macOS 和 Linux 可执行 `cat instance/facet/demo-password.txt`。九个普通账号共用随机生成的初始密码，`demo_admin` 的独立密码保存在 `instance/facet/admin-password.txt`。修改密码后，文件里的初始值不会自动更新。

默认服务监听 `0.0.0.0:5000`，启动时会显示本机和局域网地址。请只在可信网络中使用虚构数据。如果仅供本机使用或端口已占用，可运行 `python app.py --setup --host 127.0.0.1 --port 5085` 并打开[本机登录页](http://127.0.0.1:5085/login)。后续在虚拟环境中启动时可省略 `--setup`。

## 五分钟体验

在侧栏底部点击账号名称即可退出并切换角色，也可以用不同的浏览器配置文件同时登录。下表对应刚生成的演示数据。审批和付款操作会立即更新记录。

| 演示账号 | 示例单号 | 可体验的操作 |
| --- | --- | --- |
| `demo_requester` | 草稿、FC000009 | 编辑礼品包装费用草稿，查看印刷费被退回的原因。 |
| `demo_head` | FC000008 | 以部门主管身份审核首饰托盘费用。 |
| `demo_hr` | FC000007 | 核对参展差旅的高铁费用。 |
| `demo_arranger` | FA000003 | 审核工作室通勤车费用。 |
| `demo_accounting` | FC000006、FC000004 | 复核通勤费，在最终复核环节查看午餐限额。 |
| `demo_director` | FC000005 | 查看管理层审批任务和全公司费用分析。 |
| `demo_cashier` | FC000003 | 在会计报表中查看应付港币和美元金额。 |
| `demo_treasury` | FA000002、FA000001 | 查看大额待付款和转账中的报销单。 |
| `demo_studio` | FA000002 | 从申请人视角跟踪灯光设备费用。 |
| `demo_admin` | 两家公司 | 查看权限、审批流程、付款分工和审计记录。 |

FACET 与 FACET Atelier 分别使用 `FC`、`FA` 开头的独立单号。示例配置将不超过 1,000 港元的报销交给出纳，超过该金额的交给资金管理人员。

## 开发和重置

后端同时提供编译后的网页和 `/api/v1` 接口。需要前端热更新时，可在另一个终端运行 `npm --prefix frontend run dev`，打开 [Vite 开发服务器](http://127.0.0.1:5173)。后端端口有变化时，在该终端设置 `FACET_API_PORT`。

测试、备份和源码打包步骤见[工程说明](docs/engineering.md)。如需重新生成数据，先停止服务，将整个 `instance/facet` 目录移至仓库外的私有备份位置，再启动服务。

## 许可证

应用采用 [MIT 许可证](LICENSE)。字体保留各自的许可证，详见 [Noto Sans SC](frontend/public/assets/NotoSansSC-LICENSE.txt)、[Noto Serif SC](frontend/public/assets/NotoSerifSC-LICENSE.txt) 和 [Source Sans 3](frontend/public/assets/SourceSans3-LICENSE.txt)。
