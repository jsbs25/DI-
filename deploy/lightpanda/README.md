# Lightpanda 部署说明（AI 中心后台快速抓取通道）

Lightpanda（AGPL-3.0）只作独立外部进程被 ONE 调用：二进制不进仓库、
不并入 ONE 代码分发。未安装时通道自动不启用，AI 中心回落现有抓取链路，
功能不受影响。

## 服务器安装（手动，部署时执行）

1. 从官方 releases 下载与服务器架构匹配的资产（当前验证版 1.0.9）：
   https://github.com/lightpanda-io/browser/releases
   不要用 `curl | sh` 一键脚本；下载后核对发布页的校验信息与文件大小。
2. 安装到固定路径并赋执行权限：

   ```bash
   sudo install -m 0755 lightpanda /usr/local/bin/lightpanda
   lightpanda version
   lightpanda fetch --dump markdown https://example.com | head
   ```

3. 环境变量（可选，默认 auto 探测 `/usr/local/bin/lightpanda`）：

   | 变量 | 默认 | 说明 |
   | --- | --- | --- |
   | `ONE_AI_LIGHTPANDA` | auto | `0/off` 关，`1/on` 开，auto=探测到二进制才启用 |
   | `ONE_LIGHTPANDA_BIN` | 自动探测 | 二进制绝对路径 |
   | `ONE_LIGHTPANDA_TIMEOUT_MS` | 8000 | 单页超时（1000–20000） |
   | `ONE_LIGHTPANDA_CONCURRENCY` | 2 | 并发上限（1–8），满了回退现有链路 |

4. 重启 ONE 服务后生效。回滚：设 `ONE_AI_LIGHTPANDA=0` 并重启，
   或删除二进制；代码回滚 revert 本 PR 即可。

## 边界

- 只抓已过 `assertSafePublicUrl` 的公开 URL；登录、点击、表单仍走真浏览器。
- 用户可见的打开网页仍进原网页小框，本通道只作后台预读/查证加速。
- 批量抓取控制频率，遵守目标站点条款。
