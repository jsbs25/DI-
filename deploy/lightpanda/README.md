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

## VPS 受控抓取服务（主站在免费托管机时用，2026-12-17 用户批准）

主站看不见 VPS 二进制时，VPS 上跑 `service.mjs`（零依赖 Node），
Caddy 在现有域名下以受控路径反代，主站带共享密钥调用。
未配置时主站自动回落本地/现有链路，功能不受影响。

### VPS 侧（已部署形态）

1. 二进制按上文装到 `/usr/local/bin/lightpanda`。
2. 服务文件装到 `/opt/one-lightpanda-fetch/service.mjs`，
   单元 `one-lightpanda-fetch.service` 装到 `/etc/systemd/system/`。
3. 生成共享密钥（只存 VPS 与托管后台两处，不进仓库不进聊天）：

   ```bash
   umask 077
   printf 'ONE_FETCH_SHARED_SECRET=%s\n' "$(openssl rand -hex 32)" > /root/one-lightpanda-fetch.env
   chmod 600 /root/one-lightpanda-fetch.env
   systemctl daemon-reload && systemctl enable --now one-lightpanda-fetch
   ```

4. Caddy 在主域名块内加受控路径（其余流量仍反代托管机）：

   ```caddyfile
   xn--dqry4os3s3gb.com {
       handle /__one_fetch/* {
           uri strip_prefix /__one_fetch
           reverse_proxy 127.0.0.1:8796
       }
       handle {
           reverse_proxy <托管机地址>
       }
   }
   ```

   改完 `caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy`。

5. 验证（密钥从 env 文件读，不打印）：

   ```bash
   set -a; . /root/one-lightpanda-fetch.env; set +a
   curl -s -H "Authorization: Bearer $ONE_FETCH_SHARED_SECRET" \
     https://xn--dqry4os3s3gb.com/__one_fetch/healthz
   curl -s -X POST -H "Authorization: Bearer $ONE_FETCH_SHARED_SECRET" \
     -H 'content-type: application/json' \
     -d '{"url":"https://example.com","maxChars":2000}' \
     https://xn--dqry4os3s3gb.com/__one_fetch/fetch
   ```

### 主站侧（托管后台填两个变量后重启/重新部署）

| 变量 | 值 |
| --- | --- |
| `ONE_LIGHTPANDA_SERVICE_URL` | `https://xn--dqry4os3s3gb.com/__one_fetch` |
| `ONE_LIGHTPANDA_SERVICE_SECRET` | 与 VPS `/root/one-lightpanda-fetch.env` 里同一串密钥 |

可选：`ONE_LIGHTPANDA_REMOTE=0` 只关远程路；
`ONE_LIGHTPANDA_REMOTE_TIMEOUT_MS` 默认 12000。

### 安全与回滚

- 服务只认 Bearer 共享密钥（常数时间比较）；SSRF 同步+DNS+重定向逐跳
  复检，systemd 私网出站兜底；单 IP 30 次/分钟、并发 2、超时 8 秒；
  日志只记状态/耗时/主机名。
- 轮换密钥：两处同时换新值并重启服务与主站。
- 回滚：托管后台删两个变量（或设 `ONE_LIGHTPANDA_REMOTE=0`）即回落；
  VPS 侧 `systemctl disable --now one-lightpanda-fetch` 并撤 Caddy 路径。
