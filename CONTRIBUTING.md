# 协作开发

## 本地环境

使用 Windows 10/11 x64、Node.js 24、npm 和 Git。真实平台登录和采集使用系统 Chrome。

```powershell
git clone https://github.com/wucheng520/LTTLT-ecommerce-workbench.git
cd LTTLT-ecommerce-workbench
npm.cmd ci --ignore-scripts
npm.cmd ci --prefix apps/purchase --ignore-scripts
npm.cmd ci --prefix apps/sales --ignore-scripts
npm.cmd ci --prefix apps/overview --ignore-scripts
npm.cmd run check
npm.cmd run check:ui
npm.cmd test
```

从 `trunk` 创建个人开发分支，涉及并行任务时使用独立工作树。个人分支保持当前版本，按影响范围验证源码并提交，通过 Pull Request 合入 `trunk`。整合负责人统一升版，再通过 Pull Request 合入 `main`。

提交说明写明版本、功能或规范改动、完整仓库相对路径、实际验证和待验收事项。新增、删除和重命名要注明，交接引用实际提交号。

## 目录与验证

- `UI/` 维护共享界面资源，`UI/loading/` 维护加载画面。运行 `npm.cmd run sync:ui` 或 `npm.cmd run sync:loading` 更新模块分发文件。模块的 `public/ui/` 是浏览器分发路径，飞牛包的 `app/ui/` 是系统要求的包内目录。
- `.local/` 存放本地构建、缓存、测试截图、日志和包。CI 工作文件及产物位于 `.local/ci/`。本机可为调试和验收分别使用 `.local/logs/` 和 `.local/test-results/`。
- 修改业务行为时运行受影响模块的测试，例如 `npm.cmd run test:purchase`。改动界面时检查涉及的页面。真实平台登录、采集和实机安装分别记录验收结果。
- 禁止提交私有环境配置、登录态、Token、Webhook、库存文件、SQLite 数据库、运行日志和打包产物。

## 构建与发布

在整合版本通过 PR 合入 `main` 后，使用源码中的版本号运行现有 Windows、Linux、飞牛和 NAS 构建流程。NAS 镜像由负责人手动启动构建并上传。安装、部署和正式发布按项目授权执行。包的使用和运维入口见 [运行维护](docs/operations.md)。
