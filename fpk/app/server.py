#!/usr/bin/env python3
# 小家庭 数据中心服务端：静态托管（主页+模块页）+ 统一 seq 分区数据接口 + 存量迁移 + 天气代理。
#
# 数据统一落盘 var/data.json：{app:'mini-family', sections:{<分区名>:{seq,ts,ver,data}}}
# 分区命名约定：cal.*（时光日历）/ tree.*（小家族）/ 后续 <前缀>.*。
# 手机 APK（file:// 来源）经 CORS 头跨源访问；网页端同源直连。
#
# 迁移（POST /api/migrate，手动/安装后触发，幂等）：
#   NAS 本机互拉 127.0.0.1:8080（web-calendar）→ 分区加前缀 cal.
#                127.0.0.1:8093（minifamily） → 分区加前缀 tree.
#   已存在（seq>0）的分区跳过；沿用远端 seq，保证客户端 seq 语义连续。
#
# 天气（GET /api/weather?lat=&lon=）：Open-Meteo 代理 + 30 分钟缓存，
#   返回 {ok, code, temp, tmax, tmin}，中文现象文案由客户端映射。
#
# 照片书（照片目录只读接口，供 photo-book 模块用）：
#   GET /api/photos?dir=<相对子目录>&limit= → 列举照片根目录一层（照片白名单扩展名 +
#   毫秒时间戳/字节大小 + 子目录名，不递归）；根目录优先读 server.py 同目录
#   photos_root.txt（单行绝对路径），缺失则用 <server.py目录>/photos（自动创建）。
#   GET /api/photo?src=<相对路径>&th=<最长边> → 原图/缩略图字节流；th 1..2000 时
#   尝试 PIL 缩略（JPEG q=80），无 PIL 或失败回退原图。仅 GET，其余方法 405。
#
# 统一文件服务（2026-12-27，家当/日历/族谱/健康等模块图片附件）：
#   POST /api/file?path=<pic/开头相对路径> → body 原始文件字节，落盘 <DATA_ROOT>/pic/<path>
#   （tmp+os.replace 原子写，扩展名白名单防脚本落盘）；GET /pic/<path> 回文件字节（长缓存）。
#   JSON 只存元数据（图片 ID/相对路径/原始文件名/大小），不存 Base64；客户端统一经
#   js/fileservice.js 读写，禁止各业务模块自行拼路径。
#
# 安装包归档（只保留最新，便于整目录备份）：
#   启动时 + 每次 GET /version.json（手机热更新检查）时，把 www/apk 下的 *.apk/*.fpk
#   同步复制到 <数据目录>/installers/（同名同字节数则跳过），并删除归档目录里
#   不在当前包内的旧版本文件——历史安装包不在 NAS 沉淀，备份目录始终只有最新包。
import io
import json
import mimetypes
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import urllib.error
import hashlib
import zipfile
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

APPDEST = os.environ.get('TRIM_APPDEST', '/var/apps/mini-family')
# ⚠️ 实测飞牛注入的 TRIM_APPDEST 是安装根（如 /vol1/@appcenter/mini-family），不带 target 层
PKGVAR = os.environ.get('TRIM_PKGVAR', '/var/apps/mini-family/var')
WWWDIR = os.environ.get('TRIM_WWW') or os.path.join(APPDEST, 'www')
PORT = int(os.environ.get('TRIM_SERVICE_PORT') or (sys.argv[1] if len(sys.argv) > 1 else 8090))
MAX_BODY = 64 * 1024 * 1024  # 请求体上限 64MB（小家族含照片 dataURL，整包同步体积较大）
APP = 'mini-family'

# ===== NAS 端 Web 热更新（req4：GitHub Release 拉整包 → 校验 → 原子换 www）=====
# 配置 <DATA_ROOT>/ota_cfg.json：{"repo":"owner/repo","proxy":"https://ghfast.top/","channel":"stable",
#                                  "dlTimeout":60,"retries":3}（后两项可省，见 ota_cfg 默认值）
# 进度 <DATA_ROOT>/ota_state.json；缓存 <DATA_ROOT>/ota_cache.json；
# 下载 <DATA_ROOT>/ota_download.zip（Range 断点续传，取消/失败后重试不从头下）；
# 暂存 <DATA_ROOT>/ota_stage/www；旧版备份 <DATA_ROOT>/www_bak；更新日志 <DATA_ROOT>/ota_update.log。
# 发布资产约定：web-dist.zip（内含 www/ 前缀整包 + server/server.py 服务端副本）
#   + version.json（{"version","minVer","channel","notes","size","zipSha256","serverSha256"}；
#   后三项可选——旧版 server 忽略未知字段，server/server.py 条目被旧版 extractall 解出后
#   随暂存目录丢弃，完全向后兼容）。
# 两层热更（2026-12-28 v2.1.6）：换完 www 后若包内 server/server.py 与当前不同——
#   sha256 核对 + 子进程 --selfcheck 试运行（编译+模块级执行，不绑端口）→ 备份 server.py.bak
#   → 原子替换 → 写最终 done 状态 → os.execv 原地重启（PID 不变，PID 文件/app.log 句柄仍有效）；
#   校验不过则保留原版旧服务端继续服务（www 已换新）。cmd/main start 兜底：server.py 启动即崩
#   时自动回滚 server.py.bak 再试一次。
# 失败提示细分（2026-12-27 req4）：错误码 code + 失败阶段 failStage + HTTP 状态码 + 字节进度 + 日志路径，
# 覆盖：DNS 解析失败/超时/HTTP 错误/下载中断/SHA256 校验失败/包损坏/磁盘空间不足/权限不足/
#       解压或替换失败/当前版本低于 minVer 不支持该更新包。GitHub API 不通且配了 proxy 时，
#       自动走镜像固定地址 releases/latest/download/（免 api.github.com，绕开 NAS DNS/被墙问题）。
# 启动时 ota_recover_www() 兜底：断电卡在「旧目录已挪走、新目录未换入」时自动从 www_bak 回滚。
UA_OTA = {'User-Agent': 'mini-family-ota', 'Accept': 'application/vnd.github+json'}
OTA_LOG_MAX = 400  # 更新日志最多保留行数（防无限增长）


class OTAError(Exception):
    # 带错误码的更新失败：客户端按 code 展示对应排查提示，按 failStage 定位失败环节
    def __init__(self, msg, code='net', http=None, extra=None):
        super().__init__(msg)
        self.code = code
        self.http = http
        self.extra = extra or {}


class OTACancel(Exception):
    pass


OTA_CANCEL = threading.Event()  # 「取消更新」置位；下载循环逐块检查
OTA_RUN = threading.Lock()      # 防并发双任务下载


def _fmt_b(n):
    n = int(n or 0)
    if n >= 1 << 30:
        return '%.2fGB' % (n / float(1 << 30))
    if n >= 1 << 20:
        return '%.1fMB' % (n / float(1 << 20))
    if n >= 1 << 10:
        return '%dKB' % (n // (1 << 10))
    return '%dB' % n


def _net_reason(e):
    # 网络异常细分 → (错误码, 中文说明, HTTP状态码)；关键词覆盖 Linux/BusyBox 常见报错文案
    if isinstance(e, urllib.error.HTTPError):
        tips = {403: 'GitHub 接口限流或被拒（403），稍后再试',
                404: 'GitHub 上找不到该 Release/资源（404），检查 ota_cfg.json 的 repo 是否正确',
                429: 'GitHub 接口限流（429），稍后再试'}
        return 'http_%s' % e.code, tips.get(e.code, 'GitHub 返回 HTTP %s' % e.code), e.code
    reason = str(getattr(e, 'reason', '') or e)
    low = reason.lower()
    if isinstance(e, socket.timeout) or 'timed out' in low or 'timeout' in low:
        return 'timeout', '连接超时（GitHub 访问不通，可配置 proxy 镜像加速）', None
    if ('getaddrinfo' in low or 'name or service not known' in low
            or 'temporary failure in name resolution' in low
            or 'no address associated' in low or 'nodename nor servname' in low):
        return 'dns', '域名解析失败（NAS 无法解析 GitHub 域名，请检查 DNS/外网，或配置 proxy 镜像）', None
    if 'connection reset' in low:
        return 'reset', '连接被重置（网络不稳或被墙，建议配置 proxy 镜像）', None
    if 'connection refused' in low:
        return 'refused', '连接被拒绝', None
    if 'ssl' in low or 'certificate' in low:
        return 'ssl', 'SSL/TLS 证书错误（检查 NAS 系统时间/证书库）', None
    return 'net', reason or '网络连接失败', None


def _os_code(e):
    # 本地文件系统 OSError → 错误码
    if isinstance(e, OSError):
        if e.errno in (13, 1):  # EACCES / EPERM
            return 'permission'
        if e.errno == 28:  # ENOSPC
            return 'disk_full'
    return 'unknown'


def ota_log(msg):
    # 追加一行更新日志（客户端「查看日志」经 /api/ota/log 读取），超长裁剪
    try:
        path = os.path.join(DATA_ROOT, 'ota_update.log')
        with open(path, 'a', encoding='utf-8') as f:
            f.write('%s %s\n' % (time.strftime('%Y-%m-%d %H:%M:%S'), msg))
        with open(path, encoding='utf-8') as f:
            lines = f.readlines()
        if len(lines) > OTA_LOG_MAX:
            with open(path, 'w', encoding='utf-8') as f:
                f.writelines(lines[-OTA_LOG_MAX:])
    except OSError:
        pass


def ota_fail(stage, code, msg, extra=None, http=None):
    st = {'stage': 'fail', 'pct': 0, 'msg': msg, 'code': code, 'failStage': stage,
          'logFile': os.path.join(DATA_ROOT, 'ota_update.log')}
    if http:
        st['http'] = http
    if extra:
        st.update(extra)
    ota_log('FAIL stage=%s code=%s http=%s %s %s'
            % (stage, code, http or '-', msg, json.dumps(extra or {}, ensure_ascii=False)))
    ota_state(st)


def ota_cfg():
    cfg = {'repo': os.environ.get('XJ_OTA_REPO', 'zhujiang-code/mini-family'),
           'proxy': os.environ.get('XJ_OTA_PROXY', ''),
           'channel': 'stable',
           'dlTimeout': 60,  # 下载/校验单请求超时（秒）
           'retries': 3}     # 下载网络错误重试次数（断点续传）
    try:
        # utf-8-sig：兼容用户用记事本手改后留下的 BOM 头
        with open(os.path.join(DATA_ROOT, 'ota_cfg.json'), encoding='utf-8-sig') as f:
            c = json.load(f)
        for k in ('repo', 'proxy', 'channel'):
            if isinstance(c.get(k), str) and c[k]:
                cfg[k] = c[k]
        for k in ('dlTimeout', 'retries'):
            if isinstance(c.get(k), int) and c[k] > 0:
                cfg[k] = c[k]
    except Exception:
        pass
    return cfg


def ota_state_file():
    return os.path.join(DATA_ROOT, 'ota_state.json')


def ota_state(upd=None):
    st = {}
    try:
        with open(ota_state_file(), encoding='utf-8') as f:
            st = json.load(f)
    except Exception:
        st = {}
    if upd:
        st.update(upd)
        st['ts'] = int(time.time() * 1000)
        tmp = ota_state_file() + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(st, f, ensure_ascii=False)
        os.replace(tmp, ota_state_file())
    return st


def local_web_version():
    try:
        with open(os.path.join(WWWDIR, 'version.txt'), encoding='utf-8') as f:
            return f.read().strip() or 'unknown'
    except OSError:
        return 'unknown'


def ver_tuple(v):
    # 'v1.9.2'/'1.9.2' → (1,9,2)；解析失败 → (0,)
    nums = []
    for part in str(v).strip().lstrip('vV').split('.'):
        m = re.match(r'\d+', part)
        if not m:
            break
        nums.append(int(m.group()))
    return tuple(nums) if nums else (0,)


def gh_url(cfg, url):
    # 国内网络加速：可配 ghfast/ghproxy 类前缀，仅拼接 https 链接
    p = cfg.get('proxy') or ''
    if p and url.startswith('https://') and not url.startswith(p):
        return p + url
    return url


DEFAULT_MIRROR = 'https://ghfast.top/'  # 内置兜底镜像（与 ota_cfg.default.json 一致）


def _gh_candidates(cfg, url):
    """一个资源的多源候选列表（有序去重）：已配 proxy → 内置镜像 → 直连。
    url 若已带 proxy 前缀（镜像模式产物）则不再重复拼接。返回 [(源标签, 完整url)]。
    非 https 资源（本地 http/file 测试地址等）不做镜像改写，原样单候选。"""
    if not url.startswith('https://'):
        return [('direct', url)]
    raw = url
    for pre in (cfg.get('proxy') or '', DEFAULT_MIRROR):
        # 镜像模式的 URL 已带前缀：剥掉还原成 github 原始地址再组候选，避免双重前缀
        if pre and raw.startswith(pre):
            raw = raw[len(pre):]
            break
    seq = []
    if cfg.get('proxy'):
        seq.append(gh_url(cfg, raw))
    seq.append(DEFAULT_MIRROR + raw)
    seq.append(raw)
    out = []
    for u in seq:
        if u.startswith('https://') and all(u != x[1] for x in out):
            out.append((u.split('/', 3)[2], u))
    return out or [('direct', url)]


def _ota_fetch_json_any(cfg, url, what):
    """按多源候选依次抓取 JSON，全部失败抛出带尝试轨迹的 OTAError（code=manifest_*）。"""
    errs, kinds, https, labels = [], [], [], []
    for label, u in _gh_candidates(cfg, url):
        try:
            j = _ota_fetch_json(u)
            if labels:
                ota_log('manifest: ok via %s (tried %s)' % (label, ' -> '.join(labels)))
            return j
        except Exception as e:
            kind, msg, http = _net_reason(e)
            labels.append(label)
            errs.append('%s:%s' % (label, msg))
            kinds.append(kind)
            https.append(http)
            ota_log('manifest: via %s fail code=%s %s' % (label, kind, msg))
    last = len(labels) - 1
    raise OTAError('%s获取失败：%s（已依次尝试 %s）' % (what, '；'.join(errs), ' → '.join(labels)),
                   'manifest_' + (kinds[last] or 'net'), https[last])


def _ota_fetch_json(url, timeout=15):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA_OTA), timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))


def ota_check():
    cfg = ota_cfg()
    local = local_web_version()
    mirror_mode = False
    try:
        rel = _ota_fetch_json('https://api.github.com/repos/%s/releases/latest' % cfg['repo'])
    except Exception as e:
        kind, msg, http = _net_reason(e)
        ota_log('check: api fail code=%s %s' % (kind, msg))
        # GitHub API 不通 → 改走镜像固定地址 releases/latest/download/（免 api.github.com）；
        # 未配 proxy 时也用内置兜底镜像（国内 NAS 直连 GitHub 大概率不通）
        if not kind.startswith('http'):
            mirror_pre = cfg.get('proxy') or DEFAULT_MIRROR
            try:
                base = 'https://github.com/%s/releases/latest/download/' % cfg['repo']
                murl = mirror_pre + base + 'version.json'
                manifest = _ota_fetch_json(murl)
                rel = {'tag_name': str(manifest.get('version') or 'latest'),
                       'body': str(manifest.get('notes') or ''),
                       'published_at': None,
                       'assets': [
                           {'name': 'version.json', 'browser_download_url': murl,
                            'size': 0, 'digest': str(manifest.get('sha256') or '')},
                           {'name': 'web-dist.zip',
                            'browser_download_url': mirror_pre + base + 'web-dist.zip',
                            'size': int(manifest.get('size') or 0),
                            'digest': str(manifest.get('zipSha256') or '')}]}
                mirror_mode = True
                ota_log('check: mirror fallback ok via %s' % mirror_pre)
            except Exception as e2:
                kind2, msg2, http2 = _net_reason(e2)
                raise OTAError('GitHub 不可达：API %s；镜像(%s) %s'
                               % (msg, mirror_pre.split('/', 3)[2], msg2),
                               kind2 or kind, http2 or http, {'via': 'api+mirror'})
        else:
            raise OTAError(msg, kind, http, {'via': 'api'})
    remote = str(rel.get('tag_name') or '').lstrip('vV') or 'unknown'
    notes = str(rel.get('body') or '')
    min_ver = ''
    server_sha = ''
    manifest = None
    asset = None
    for a in rel.get('assets') or []:
        name = a.get('name') or ''
        if name == 'version.json' and manifest is None:
            manifest = _ota_fetch_json_any(cfg, a['browser_download_url'], '版本信息 version.json')
        if name == 'web-dist.zip' and asset is None:
            asset = {'name': name, 'size': int(a.get('size') or 0),
                     'url': a['browser_download_url'],
                     'sha256': str(a.get('digest') or '')}
    if isinstance(manifest, dict):
        if manifest.get('version'):
            remote = str(manifest['version'])
        notes = str(manifest.get('notes') or notes)
        min_ver = str(manifest.get('minVer') or '')
        server_sha = str(manifest.get('serverSha256') or '')
        if manifest.get('zipUrl') and not asset:
            # 镜像/自建 version.json 可直接内附 zip 地址（zipUrl/sha256/size 可选）
            asset = {'name': 'web-dist.zip', 'size': int(manifest.get('size') or 0),
                     'url': str(manifest['zipUrl']), 'sha256': str(manifest.get('sha256') or '')}
    if not asset:
        raise OTAError('Release 里没有 web-dist.zip 更新包（发布不完整）', 'no_asset')
    upd = ver_tuple(remote) > ver_tuple(local)
    force = bool(min_ver) and ver_tuple(min_ver) > ver_tuple(local)
    info = {'ok': True, 'local': local, 'remote': remote, 'tag': rel.get('tag_name'),
            'notes': notes, 'update': upd, 'force': force, 'asset': asset,
            'minVer': min_ver, 'serverSha256': server_sha, 'mirror': mirror_mode,
            'publishedAt': rel.get('published_at'),
            'cfg': {'repo': cfg['repo'], 'channel': cfg['channel'], 'proxy': bool(cfg['proxy'])}}
    try:
        with open(os.path.join(DATA_ROOT, 'ota_cache.json'), 'w', encoding='utf-8') as f:
            json.dump(info, f, ensure_ascii=False)
    except OSError:
        pass
    return info


def _ota_check_disk(need, where):
    free = shutil.disk_usage(DATA_ROOT).free
    if free < need:
        raise OTAError('磁盘空间不足：%s 需要约 %s，当前可用 %s（目录 %s）'
                       % (where, _fmt_b(need), _fmt_b(free), DATA_ROOT), 'disk_full',
                       extra={'freeBytes': int(free), 'needBytes': int(need)})


def _ota_download(cfg, asset, cancel):
    # 断点续传（Range）+ 网络错误指数退避重试 → ota_download.zip
    # 失败抛 OTAError（code=download_*），用户取消抛 OTACancel
    url = asset.get('url')
    if not url:
        raise OTAError('没有可下载的更新地址，请先「检查更新」', 'no_url')
    total_hint = int(asset.get('size') or 0)
    timeout = int(cfg.get('dlTimeout') or 60)
    retries = max(1, int(cfg.get('retries') or 3))
    dst = os.path.join(DATA_ROOT, 'ota_download.zip')

    def _dl_one(url):
        """单一源下载（Range 断点续传 + 网络错误指数退避重试）；失败抛 OTAError(code=download_*)."""
        for attempt in range(1, retries + 1):
            done = os.path.getsize(dst) if os.path.isfile(dst) else 0
            if total_hint and done > total_hint:
                done = 0
                try:
                    os.remove(dst)
                except OSError:
                    pass
            if total_hint and done == total_hint:
                return  # 断点文件已完整（上次校验失败留下），直接进校验，避免 Range 越界 416
            if not done:
                need = int((total_hint or 100 * 1024 * 1024) * 1.2) + 32 * 1024 * 1024
                _ota_check_disk(need, '下载更新包')

            def prog(msg=None, done=done, total=0, attempt=attempt, resume=False):
                st = {'stage': 'download', 'attempt': attempt, 'resume': resume,
                      'bytes': {'done': int(done), 'total': int(total or 0)},
                      'msg': msg or ('下载更新包 %s/%s' % (_fmt_b(done), _fmt_b(total) if total else '?'))}
                if total:
                    st['pct'] = min(99, done * 100 // total)
                ota_state(st)

            headers = dict(UA_OTA)
            if done:
                headers['Range'] = 'bytes=%d-' % done
            try:
                req = urllib.request.Request(url, headers=headers)
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    resume = r.status == 206 and done > 0
                    if r.status == 200:
                        done = 0  # 服务器不支持续传 → 从头下
                    cl = r.headers.get('Content-Length')
                    total = (int(cl) + done) if cl else (total_hint or 0)
                    prog('下载更新包%s %s/%s' % ('·续传' if resume else '',
                                                _fmt_b(done), _fmt_b(total) if total else '?'),
                         done, total, attempt, resume)
                    ota_log('download: attempt=%d status=%s from_byte=%d total=%s'
                            % (attempt, r.status, done, total or '?'))
                    with open(dst, 'ab' if resume else 'wb') as f:
                        while True:
                            if cancel.is_set():
                                raise OTACancel()
                            chunk = r.read(65536)
                            if not chunk:
                                break
                            f.write(chunk)
                            done += len(chunk)
                            if total:
                                prog(done=done, total=total, attempt=attempt, resume=resume)
                    if total and done < total:
                        raise OTAError('下载中断：连接提前断开（已下 %s/%s）'
                                       % (_fmt_b(done), _fmt_b(total)), 'download_short',
                                       extra={'bytesDone': done, 'bytesTotal': total})
                    return
            except (OTACancel, OTAError):
                raise
            except Exception as e:
                kind, msg, http = _net_reason(e)
                ota_log('download: attempt=%d fail code=%s %s' % (attempt, kind, msg))
                if cancel.is_set():
                    raise OTACancel()
                if attempt >= retries or kind.startswith('http'):
                    raise OTAError('下载失败（第 %d/%d 次尝试，已下 %s）：%s'
                                   % (attempt, retries, _fmt_b(done), msg),
                                   'download_' + kind, http,
                                   {'bytesDone': done, 'retries': retries})
                time.sleep(min(30, 2 ** attempt))  # 退避后重试，靠 Range 续传

    # 多源依次尝试：已配镜像 → 内置镜像 → 直连。内容同一份文件，断点跨源续传，
    # 最终以 sha256 校验兜底；全部源失败才报错并附尝试轨迹
    tried, last = [], None
    for clabel, curl in _gh_candidates(cfg, url):
        try:
            _dl_one(curl)
            if tried:
                ota_log('download: ok via %s (after %s)' % (clabel, ' -> '.join(tried)))
            return
        except OTACancel:
            raise
        except OTAError as e:
            last = e
            tried.append(clabel)
            ota_log('download: via %s fail code=%s %s' % (clabel, e.code, str(e)[:100]))
    raise OTAError('下载失败（已依次尝试 %s）：%s' % (' → '.join(tried) or '?', last),
                   last.code if last else 'download_net',
                   extra={'retries': retries})


def _server_self_update(srv_src, info, stage_dir, dst_zip):
    """两层 OTA 第二层：用更新包内的 server/server.py 热更服务端自身并原地重启。
    sha256 核对 + 子进程 --selfcheck 试运行（语法编译+模块级代码执行，不绑端口）→
    备份 server.py.bak → 原子替换 → 清理下载缓存/暂存目录 → 写最终 done 状态
    → os.execv 原地重启（Linux 下 PID 不变，cmd/main 的 PID 文件与 app.log 句柄仍有效）。
    重启成功本函数不返回；未通过/失败返回 (False, 中文原因)，调用方按
    「网页已更新、服务端保留原版/待重启」收尾，不影响已换好的 www。"""
    cur = os.path.abspath(__file__)
    try:
        with open(srv_src, 'rb') as f:
            new_data = f.read()
    except OSError as e:
        return False, '读取包内 server.py 失败：%s' % e
    want = str(info.get('serverSha256') or '').split(':')[-1].lower()
    if want:
        got = hashlib.sha256(new_data).hexdigest()
        if got != want:
            ota_log('server: sha mismatch want=%s got=%s' % (want[:12], got[:12]))
            return False, 'server.py SHA256 校验失败，已保留原版'
    try:
        with open(cur, 'rb') as f:
            cur_data = f.read()
    except OSError as e:
        return False, '读取当前 server.py 失败：%s' % e
    if new_data == cur_data:
        return False, ''  # 服务端与当前一致，无需热更（不算告警）
    py = sys.executable or 'python3'
    try:
        r = subprocess.run([py, srv_src, '--selfcheck'], capture_output=True, timeout=30)
        if r.returncode != 0:
            tail = (r.stderr or b'').decode('utf-8', 'replace').strip().splitlines()[-3:]
            raise RuntimeError(' | '.join(tail) or 'exit %s' % r.returncode)
    except Exception as e:
        ota_log('server: selfcheck failed %s' % e)
        return False, '新 server.py 试运行未通过，已保留原版（%s）' % str(e)[:200]
    bak = cur + '.bak'
    try:
        with open(bak, 'wb') as f:
            f.write(cur_data)
    except OSError as e:
        return False, '备份 server.py.bak 失败：%s' % e
    try:
        tmp = cur + '.new'
        with open(tmp, 'wb') as f:
            f.write(new_data)
        os.replace(tmp, cur)
    except OSError as e:
        return False, '替换 server.py 失败：%s' % e
    ota_log('server: updated, backup=%s, execv restart' % bak)
    shutil.rmtree(stage_dir, ignore_errors=True)
    try:
        os.remove(dst_zip)
    except OSError:
        pass
    # 重启前写最终完成状态：重启后 /api/ota/state 仍返回 done，前端据此刷新页面
    ota_state({'stage': 'done', 'pct': 100, 'version': local_web_version(),
               'serverUpdated': True,
               'msg': '更新完成（含服务端），服务已自动重启，刷新页面生效'})
    try:
        sys.stdout.flush()
        sys.stderr.flush()
    except Exception:
        pass
    try:
        os.execv(py, [py, cur] + sys.argv[1:])
    except Exception as e:
        ota_log('server: execv failed %s' % e)
        return False, 'server.py 已更新但自动重启失败：%s（重启应用后生效）' % str(e)[:200]


def ota_apply_async():
    if not OTA_RUN.acquire(blocking=False):
        st = ota_state()
        st['msg'] = '已有更新任务进行中，请等待完成或先取消'
        return st
    OTA_CANCEL.clear()
    threading.Thread(target=_ota_work, daemon=True).start()
    return ota_state({'stage': 'starting', 'pct': 0, 'msg': '开始更新'})


def _ota_work():
    stage = 'prepare'
    try:
        cfg = ota_cfg()
        try:
            with open(os.path.join(DATA_ROOT, 'ota_cache.json'), encoding='utf-8') as f:
                info = json.load(f)
        except Exception:
            raise OTAError('没有可用的更新信息，请先「检查更新」', 'no_info')
        asset = info.get('asset') or {}
        min_ver = str(info.get('minVer') or '')
        local = local_web_version()
        if min_ver and ver_tuple(min_ver) > ver_tuple(local):
            raise OTAError('当前版本 %s 低于更新包最低要求 %s，不支持该更新包，请整包升级'
                           % (local, min_ver), 'unsupported')
        ota_log('apply: start local=%s remote=%s mirror=%s'
                % (local, info.get('remote'), bool(info.get('mirror'))))
        stage = 'download'
        _ota_download(cfg, asset, OTA_CANCEL)
        if OTA_CANCEL.is_set():
            raise OTACancel()
        stage = 'verify'
        ota_state({'stage': 'verify', 'pct': 0, 'msg': '校验包完整性'})
        dst = os.path.join(DATA_ROOT, 'ota_download.zip')
        size = os.path.getsize(dst)
        sha = (asset.get('sha256') or '').split(':')[-1]
        if sha:
            h = hashlib.sha256()
            with open(dst, 'rb') as f:
                for blk in iter(lambda: f.read(1 << 20), b''):
                    h.update(blk)
            if h.hexdigest() != sha:
                raise OTAError('SHA256 校验失败，更新包不完整（文件 %s，期望 %s…，实际 %s…），请重试'
                               % (_fmt_b(size), sha[:12], h.hexdigest()[:12]), 'verify_failed',
                               extra={'fileSize': size, 'shaExpect': sha, 'shaActual': h.hexdigest()})
        try:
            z = zipfile.ZipFile(dst)
        except zipfile.BadZipFile:
            raise OTAError('更新包损坏（不是有效 zip，文件 %s），请重试下载' % _fmt_b(size),
                           'bad_zip', extra={'fileSize': size})
        with z:
            if z.testzip() is not None:
                raise OTAError('更新包内部校验失败（CRC 错误），包已损坏', 'bad_zip',
                               extra={'fileSize': size})
            names = z.namelist()
            if not any(n == 'www/' or n.startswith('www/') for n in names):
                raise OTAError('更新包格式不符：缺少 www/ 目录，当前版本不支持该包', 'bad_format')
            stage = 'extract'
            unzip_bytes = sum(i.file_size for i in z.infolist())
            _ota_check_disk(int(unzip_bytes * 1.3) + 16 * 1024 * 1024, '解压更新包')
            stage_dir = os.path.join(DATA_ROOT, 'ota_stage')
            shutil.rmtree(stage_dir, ignore_errors=True)
            os.makedirs(stage_dir, exist_ok=True)
            try:
                z.extractall(stage_dir)
            except OSError as e:
                raise OTAError('解压失败：%s（目录 %s）' % (e.strerror or e, stage_dir),
                               _os_code(e) if _os_code(e) != 'unknown' else 'extract_failed',
                               extra={'fileSize': size})
        src = os.path.join(stage_dir, 'www')
        if not os.path.isdir(src):
            raise OTAError('更新包解压后没有 www/ 目录', 'bad_format')
        stage = 'swap'
        bak = os.path.join(DATA_ROOT, 'www_bak')
        ota_state({'stage': 'swap', 'pct': 0, 'msg': '替换 www'})
        ota_log('swap: %s -> %s (bak %s)' % (src, WWWDIR, bak))
        if os.path.exists(bak):
            shutil.rmtree(bak)
        try:
            os.rename(WWWDIR, bak)  # 旧版整体挪走，秒级切换（静态文件逐请求读取，无需重启）
        except OSError as e:
            raise OTAError('替换失败：旧目录挪走时出错（%s，检查 %s 权限/占用）' % (e.strerror or e, WWWDIR),
                           _os_code(e) if _os_code(e) != 'unknown' else 'swap_failed')
        try:
            os.rename(src, WWWDIR)
        except Exception as e:
            os.rename(bak, WWWDIR)  # 换入失败立即回滚旧版
            raise OTAError('替换失败：新目录换入出错（%s），已回滚旧版' % (getattr(e, 'strerror', None) or e),
                           _os_code(e) if _os_code(e) != 'unknown' else 'swap_failed')
        # ---- 两层热更第二层：包内带 server/server.py 时热更服务端自身 ----
        stage = 'server'
        srv_src = os.path.join(stage_dir, 'server', 'server.py')
        server_warn = ''
        if os.path.isfile(srv_src):
            ota_state({'stage': 'server', 'pct': 95, 'msg': '检查服务端更新'})
            _updated, server_warn = _server_self_update(srv_src, info, stage_dir, dst)
            if _updated:
                return  # 已 execv 自重启，后续代码不会执行（双保险）
        shutil.rmtree(stage_dir, ignore_errors=True)
        try:
            os.remove(dst)
        except OSError:
            pass
        ver = local_web_version()
        msg = '更新完成，刷新页面生效' + ('（服务端：%s）' % server_warn if server_warn else '')
        ota_log('apply: done version=%s%s' % (ver, ' server_warn=%s' % server_warn if server_warn else ''))
        ota_state({'stage': 'done', 'pct': 100, 'msg': msg, 'version': ver,
                   'serverUpdated': False})
    except OTACancel:
        ota_log('apply: cancelled by user')
        ota_state({'stage': 'cancel', 'pct': 0,
                   'msg': '已取消更新（已下载部分保留，再次更新将从断点续传）'})
    except OTAError as e:
        ota_fail(stage, e.code, str(e), e.extra, e.http)
    except Exception as e:
        ota_fail(stage, 'unknown', '更新失败：%s' % e)
    finally:
        OTA_RUN.release()


def ota_recover_www():
    # 断电/进程中断可能卡在「旧目录已挪走、新目录未换入」之间：启动时检测并自动回滚旧版
    bak = os.path.join(DATA_ROOT, 'www_bak')
    try:
        if not os.path.isdir(WWWDIR) and os.path.isdir(bak):
            os.rename(bak, WWWDIR)
            ota_log('recover: www missing, restored from www_bak')
    except Exception as e:
        try:
            ota_log('recover: failed %s' % e)
        except Exception:
            pass


def ota_save_cfg(payload):
    cfg = ota_cfg()
    for k in ('repo', 'proxy', 'channel'):
        if isinstance(payload.get(k), str):
            cfg[k] = payload[k].strip()
    tmp = os.path.join(DATA_ROOT, 'ota_cfg.json.tmp')
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(cfg, f, ensure_ascii=False)
    os.replace(tmp, os.path.join(DATA_ROOT, 'ota_cfg.json'))
    return {'ok': True, 'cfg': cfg}


def _ensure_dir(path):
    # 目录可创建且可读写返回 True（试写探针文件验证真实权限）
    try:
        os.makedirs(path, exist_ok=True)
        probe = os.path.join(path, '.probe')
        with open(probe, 'w') as f:
            f.write('ok')
        os.remove(probe)
        return True
    except Exception:
        return False


# 数据目录：探测式择优（v1.2.0）。实测飞牛文件管理器「应用文件」区的物理基址是
# /volN/@appshare/<app>（data-share 声明创建，目录名=appname），规范文档写的 @appdata
# 与实际不符。按下列优先级逐个做写探针，选第一个可写的；全部失败回落 /tmp 保证启动。
# 探测明细记入 DATA_ROOT_DETAIL，/api/debug 可查。
APPSHARE_DIR = '/vol1/@appshare/' + APP  # 「应用文件」区目录（用户可直接备份）
SHARE_DIR = os.path.join(APPDEST, 'shares', 'mini-family')  # 安装目录兜底（必可写）
DATA_CANDIDATES = [
    ('appshare', APPSHARE_DIR),
    ('pkgvar', PKGVAR),
    ('appdest-shares', SHARE_DIR),
    ('legacy-var', '/var/apps/mini-family/var'),
]
DATA_ROOT_DETAIL = []
DATA_ROOT = None
_ENV_DATA = os.environ.get('XJ_DATA_ROOT')  # 测试/调试注入：强制指定数据目录，跳过探测
if _ENV_DATA and _ensure_dir(_ENV_DATA):
    DATA_ROOT = _ENV_DATA
    DATA_ROOT_DETAIL.append({'name': 'env', 'path': _ENV_DATA, 'writable': True})
for _name, _dir in DATA_CANDIDATES:
    _ok = _ensure_dir(_dir)
    DATA_ROOT_DETAIL.append({'name': _name, 'path': _dir, 'writable': _ok})
    if _ok and DATA_ROOT is None:
        DATA_ROOT = _dir
if DATA_ROOT is None:
    DATA_ROOT = '/tmp/mini-family-data'
    _ensure_dir(DATA_ROOT)
    DATA_ROOT_DETAIL.append({'name': 'tmp', 'path': DATA_ROOT, 'writable': True})
DATA_FILE = os.path.join(DATA_ROOT, 'data.json')
# 历史数据路径：启动时发现候选位置里有 data.json 而选定位置没有则自动搬迁（幂等）。
MIGRATE_FILES = [os.path.join(d, 'data.json') for _, d in DATA_CANDIDATES] + [
    '/var/apps/mini-family/var/data.json',
]


def migrate_legacy_data():
    # 新位置已有数据则不动；否则把找到的第一个旧文件搬过来
    if os.path.exists(DATA_FILE):
        return None
    os.makedirs(DATA_ROOT, exist_ok=True)
    seen = set()
    for src in MIGRATE_FILES:
        key = os.path.abspath(src)
        if key == os.path.abspath(DATA_FILE) or key in seen:
            continue
        seen.add(key)
        if os.path.exists(src):
            try:
                shutil.move(src, DATA_FILE)
                print('migrated legacy data %s -> %s' % (src, DATA_FILE), flush=True)
                return src
            except Exception as e:
                print('legacy migrate failed: %s' % e, flush=True)
    return None


def seed_ota_cfg():
    # 随包预置默认 OTA 源（fpk/app/ota_cfg.default.json，build-fpk.ps1 生成）：
    # 1) 数据目录还没有 ota_cfg.json → 拷入默认；
    # 2) 已有配置但 proxy 键缺失或为空（2.1.0 之前的旧配置）→ 只补 proxy 默认镜像，
    #    其余字段一律不动（网页端改过的 repo/channel 保留）。proxy 明确配置过的视为
    #    用户意愿，不改。生效无需重启：每次检查/更新都重新读 ota_cfg.json。
    dst = os.path.join(DATA_ROOT, 'ota_cfg.json')
    default = {'repo': 'zhujiang95/mini-family', 'proxy': 'https://ghfast.top/', 'channel': 'stable'}
    src = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ota_cfg.default.json')
    if os.path.exists(src):
        try:
            with open(src, encoding='utf-8') as f:
                default.update(json.load(f))
        except Exception:
            pass
    if not os.path.exists(dst):
        try:
            shutil.copyfile(src, dst)
            print('ota config seeded: %s' % default.get('repo', ''), flush=True)
        except OSError as e:
            print('ota config seed failed: %s' % e, flush=True)
        return
    # 旧配置自愈：缺 proxy 或 proxy 为空 → 补默认镜像
    try:
        with open(dst, encoding='utf-8-sig') as f:
            cur = json.load(f)
    except Exception as e:
        # 文件损坏（非 JSON/BOM/截断）：备份为 .bad-<时间> 后重置为默认，保证 OTA 可用
        bad = dst + '.bad-' + time.strftime('%Y%m%d-%H%M%S')
        try:
            os.replace(dst, bad)
            shutil.copyfile(src, dst)
            print('ota config broken (%s), reset to default: %s' % (e, bad), flush=True)
        except OSError as e2:
            print('ota config reset failed: %s' % e2, flush=True)
        return
    if not isinstance(cur, dict) or cur.get('proxy'):
        return
    cur['proxy'] = default.get('proxy', 'https://ghfast.top/')
    tmp = dst + '.tmp'
    try:
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(cur, f, ensure_ascii=False, indent=2)
        os.replace(tmp, dst)
        print('ota config proxy filled: %s' % cur['proxy'], flush=True)
    except OSError as e:
        print('ota config proxy fill failed: %s' % e, flush=True)


def sync_installers():
    # 安装包归档：www/apk 下的 *.apk/*.fpk → <数据目录>/installers/，只保留最新。
    # 同名同字节数跳过，新版本覆盖；归档目录里不在当前包内的旧文件直接删除
    # （历史版本不沉淀 NAS，需要时从构建机 dist/GitHub 找）。任何失败静默吞掉。
    src_dir = os.path.join(WWWDIR, 'apk')
    dst_dir = os.path.join(DATA_ROOT, 'installers')
    try:
        names = [n for n in os.listdir(src_dir)
                 if n.lower().endswith(('.apk', '.fpk')) and not n.endswith('.tmp')]
    except OSError:
        return [], []
    if not _ensure_dir(dst_dir):
        return [], []
    copied = []
    for n in names:
        src, dst = os.path.join(src_dir, n), os.path.join(dst_dir, n)
        try:
            if os.path.isfile(dst) and os.path.getsize(dst) == os.path.getsize(src):
                continue
            shutil.copy2(src, dst)
            copied.append(n)
        except OSError:
            continue
    removed = []
    try:
        keep = set(names)
        for n in os.listdir(dst_dir):
            if n not in keep:
                os.remove(os.path.join(dst_dir, n))
                removed.append(n)
    except OSError:
        pass
    return copied, removed


def scan_storage_dirs():
    # 只读扫描各存储空间（<=4 层深），定位所有名为 mini-family 的目录及
    # 含 data.json 的目录——用于核对飞牛「应用文件」区目录的真实物理路径。
    hits = []
    scanned = [0]
    LIMIT = 30000
    SKIP = {'@docker', 'docker', '@tmp', 'tmp', '@Recycle', '@recycle', 'node_modules', '.git'}

    def probe(base):
        for dirpath, dirnames, filenames in os.walk(base):
            rel = os.path.relpath(dirpath, base)
            depth = 0 if rel == '.' else rel.count(os.sep) + 1
            if depth > 4:
                dirnames[:] = []
                continue
            scanned[0] += len(filenames) + 1
            if scanned[0] > LIMIT or len(hits) >= 40:
                dirnames[:] = []
                continue
            bn = os.path.basename(dirpath)
            dirnames[:] = [d for d in dirnames if d not in SKIP]
            if bn == 'mini-family' or 'data.json' in filenames:
                try:
                    finfo = {f: os.path.getsize(os.path.join(dirpath, f)) for f in filenames[:20]}
                except Exception:
                    finfo = filenames[:20]
                hits.append({'path': dirpath, 'files': finfo})
                if bn == 'mini-family':
                    dirnames[:] = []  # 命中目标目录后不再深入

    for base in ('/vol1', '/vol2', '/vol3', '/vol01', '/vol02', '/vol03'):
        if os.path.isdir(base):
            try:
                probe(base)
            except Exception as e:
                hits.append({'path': base, 'err': str(e)})
    return {'scanned_entries': scanned[0], 'hits': hits}


LOCK = threading.Lock()
WEATHER_LOCK = threading.Lock()
WEATHER_CACHE = {}   # (lat, lon) -> (ts_ms, payload)
WEATHER_TTL = 30 * 60 * 1000

# 迁移源：NAS 本机旧应用（host, port, expect_app, 分区前缀）
MIGRATE_SOURCES = [
    ('127.0.0.1', 8080, 'web-calendar', 'cal.'),
    ('127.0.0.1', 8093, 'minifamily', 'tree.'),
]


def normalize(state):
    # 兼容可能的历史格式：{sections:{name:{seq,ts,ver,data}}} → 校验后返回
    if not isinstance(state, dict):
        return None
    secs = {}
    if isinstance(state.get('sections'), dict):
        for name, s in state['sections'].items():
            if isinstance(s, dict) and 'data' in s:
                secs[str(name)] = {
                    'seq': int(s.get('seq') or 1),
                    'ts': int(s.get('ts') or 0),
                    'ver': str(s.get('ver') or ''),
                    'data': s.get('data')
                }
    if not secs:
        return None
    return {'app': APP, 'sections': secs}


def load_state():
    try:
        with open(DATA_FILE, 'r', encoding='utf-8') as f:
            state = normalize(json.load(f))
        if state:
            return state
    except Exception:
        pass
    return {'app': APP, 'sections': {}}


def save_state(state):
    os.makedirs(DATA_ROOT, exist_ok=True)
    tmp = DATA_FILE + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(state, f, ensure_ascii=False)
    os.replace(tmp, DATA_FILE)  # 原子替换，避免写一半被读到


SNAPSHOT_KEEP = 3              # 数据快照保留份数：只留最近 3 次
DATABAK_DIR = os.path.join(DATA_ROOT, 'databak')  # 快照统一放数据目录下 databak/ 子目录


def _prune_baks():
    # databak/ 里只保留最近 SNAPSHOT_KEEP 份快照，多余的最旧先删
    try:
        baks = sorted(f for f in os.listdir(DATABAK_DIR) if f.startswith('data.json.bak-'))
        for old in baks[:-SNAPSHOT_KEEP]:
            try:
                os.remove(os.path.join(DATABAK_DIR, old))
            except OSError:
                pass
    except OSError:
        pass


def _bak_list():
    # databak/ 快照清单（新→旧）：/api/debug 展示用
    try:
        out = []
        for n in sorted((f for f in os.listdir(DATABAK_DIR) if f.startswith('data.json.bak-')),
                        reverse=True):
            p = os.path.join(DATABAK_DIR, n)
            out.append({'name': n, 'size': os.path.getsize(p)})
        return out
    except OSError:
        return []


def migrate_legacy_baks():
    # 旧版快照散在数据目录根（data.json.bak-*）：启动时一次性挪进 databak/ 并按份数裁剪
    try:
        legacy = sorted(f for f in os.listdir(DATA_ROOT) if f.startswith('data.json.bak-'))
        if not legacy:
            return
        if not _ensure_dir(DATABAK_DIR):
            return
        moved = 0
        for n in legacy:
            try:
                os.replace(os.path.join(DATA_ROOT, n), os.path.join(DATABAK_DIR, n))
                moved += 1
            except OSError:
                pass
        if moved:
            _prune_baks()
            print('legacy data backups moved to databak/: %d' % moved, flush=True)
    except OSError:
        pass


def snapshot_before_import(state):
    """写入分区前快照当前数据 → <DATA_ROOT>/databak/data.json.bak-<时间>，保留最近 SNAPSHOT_KEEP 份。
    任何分区写入（含设备端同步推送）都会先留底，误导入可从这里整包恢复。"""
    try:
        if not (state.get('sections') or {}):
            return None
        if not _ensure_dir(DATABAK_DIR):
            return None
        # 文件名带毫秒：同一秒内连续推送也各成一份，不互相覆盖
        name = 'data.json.bak-' + time.strftime('%Y%m%d-%H%M%S') + '-%03d' % (int(time.time() * 1000) % 1000)
        path = os.path.join(DATABAK_DIR, name)
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(state, f, ensure_ascii=False)
        _prune_baks()
        return 'databak/' + name
    except OSError:
        return None


def fetch_remote_sections(url, expect_app):
    with urllib.request.urlopen(url, timeout=5) as r:
        st = json.loads(r.read().decode('utf-8'))
    app = st.get('app')
    if app != expect_app:
        raise ValueError('remote app is %r, expect %r' % (app, expect_app))
    secs = st.get('sections')
    return secs if isinstance(secs, dict) else {}


def do_migrate():
    migrated, skipped, errors = {}, [], []
    with LOCK:
        state = load_state()
        for host, port, expect_app, prefix in MIGRATE_SOURCES:
            try:
                remote = fetch_remote_sections('http://%s:%d/api/data' % (host, port), expect_app)
            except Exception as e:
                errors.append({'source': '%s:%d' % (host, port), 'err': str(e)})
                continue
            for name, s in remote.items():
                if not isinstance(s, dict) or 'data' not in s:
                    continue
                target = prefix + str(name)
                prev = state['sections'].get(target)
                if prev and int(prev.get('seq') or 0) > 0:
                    skipped.append(target)  # 幂等：已有数据不覆盖
                    continue
                seq = int(s.get('seq') or 1)
                state['sections'][target] = {
                    'seq': seq,  # 沿用远端 seq，客户端 seq 语义连续
                    'ts': int(s.get('ts') or 0),
                    'ver': str(s.get('ver') or ''),
                    'data': s.get('data')
                }
                migrated[target] = seq
        if migrated:
            save_state(state)
    return {'ok': True, 'migrated': migrated, 'skipped': skipped, 'errors': errors}


def fetch_weather(lat, lon):
    key = (lat, lon)
    now = int(time.time() * 1000)
    with WEATHER_LOCK:
        hit = WEATHER_CACHE.get(key)
        if hit and now - hit[0] < WEATHER_TTL:
            return hit[1]
    url = ('https://api.open-meteo.com/v1/forecast?latitude=%s&longitude=%s'
           '&current_weather=true&daily=temperature_2m_max,temperature_2m_min'
           '&timezone=auto&forecast_days=1') % (lat, lon)
    with urllib.request.urlopen(url, timeout=10) as r:
        d = json.loads(r.read().decode('utf-8'))
    cw = d.get('current_weather') or {}
    daily = d.get('daily') or {}
    payload = {
        'ok': bool(cw),
        'code': cw.get('weathercode'),
        'temp': cw.get('temperature'),
        'tmax': (daily.get('temperature_2m_max') or [None])[0],
        'tmin': (daily.get('temperature_2m_min') or [None])[0]
    }
    with WEATHER_LOCK:
        WEATHER_CACHE[key] = (now, payload)
    return payload


# ---------- 照片书：照片根目录 / 路径防穿越 / 列举 / 缩略图 ----------
SERVER_DIR = os.path.dirname(os.path.abspath(__file__))
PHOTO_EXTS = {'.jpg', '.jpeg', '.png', '.webp', '.gif'}  # 照片扩展名白名单
PHOTO_LIST_DEFAULT = 2000  # /api/photos 默认返回上限
PHOTO_LIST_MAX = 5000      # ?limit= 可调上限


def photos_root():
    # 照片根目录：优先 server.py 同目录 photos_root.txt 首行（单行绝对路径，改配置无需重启）；
    # 文件缺失/内容非法 → 用 <server.py目录>/photos 并自动创建。
    try:
        with open(os.path.join(SERVER_DIR, 'photos_root.txt'), 'r', encoding='utf-8-sig') as f:
            line = f.readline().strip()
        if line and os.path.isabs(line):
            return line
    except Exception:
        pass
    root = os.path.join(SERVER_DIR, 'photos')
    try:
        os.makedirs(root, exist_ok=True)
    except Exception:
        pass
    return root


def norm_photo_rel(rel):
    # 相对路径规范化：去首尾空白与斜杠、统一 '/' 分隔、忽略空段与 '.'；
    # 任一路径段为 '..' → 返回 None（调用方回 400，防目录穿越）
    rel = (rel or '').strip().strip('/\\')
    segs = []
    for seg in rel.replace('\\', '/').split('/'):
        if seg in ('', '.'):
            continue
        if seg == '..':
            return None
        segs.append(seg)
    return '/'.join(segs)


def resolve_photo_path(root, rel):
    # root + rel 拼出绝对路径，并确认仍落在 root 内（防穿越双保险）；越界返回 None
    root = os.path.abspath(root)
    full = os.path.abspath(os.path.join(root, rel))
    try:
        if os.path.commonpath([root, full]) != root:
            return None
    except ValueError:  # Windows 跨盘符等极端情形
        return None
    return full


def list_photos(root, rel, limit):
    # 列举 root/rel 一层：照片（白名单扩展名 + 毫秒 mtime + 字节大小）与子目录名（不递归）。
    # 目录不可读返回 None（调用方回 404）；单个条目失效跳过。
    base = resolve_photo_path(root, rel)
    if not base:
        return None
    dirs, photos = [], []
    try:
        with os.scandir(base) as it:
            for e in it:
                try:
                    if e.is_dir(follow_symlinks=False):
                        dirs.append({'name': e.name})
                        continue
                    if not e.is_file(follow_symlinks=False):
                        continue
                    if os.path.splitext(e.name)[1].lower() not in PHOTO_EXTS:
                        continue
                    st = e.stat(follow_symlinks=False)
                    photos.append({
                        'name': e.name,
                        'src': (rel + '/' + e.name) if rel else e.name,
                        'ts': int(st.st_mtime * 1000),  # 毫秒时间戳，前端按年月分组
                        'size': st.st_size,
                    })
                except OSError:
                    continue
    except OSError:
        return None
    dirs.sort(key=lambda d: d['name'])
    photos.sort(key=lambda p: p['name'])
    return dirs, photos[:limit]


# ---------- 统一文件服务 ----------
FILE_EXTS = {'.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.heic', '.heif',
             '.pdf', '.txt', '.csv'}


def file_root():
    root = os.path.join(DATA_ROOT, 'pic')
    _ensure_dir(root)
    return root


def save_file(rel, data):
    # rel 必须以 pic/ 开头且扩展名在白名单；落盘时剥掉 pic/ 前缀拼到 DATA_ROOT/pic 下
    # （与 GET /pic/<path> 的读取路径一致：读侧也是剥前缀 + file_root()），原子写返回绝对路径
    rel = norm_photo_rel(rel)
    if not rel or not rel.startswith('pic/'):
        return None
    if os.path.splitext(rel)[1].lower() not in FILE_EXTS:
        return None
    sub = rel[len('pic/'):]
    full = resolve_photo_path(file_root(), sub)
    if not full:
        return None
    _ensure_dir(os.path.dirname(full))
    tmp = full + '.tmp'
    with open(tmp, 'wb') as f:
        f.write(data)
    os.replace(tmp, full)
    return full


def pic_stats():
    root = file_root()
    total, size = 0, 0
    for dp, _dn, fn in os.walk(root):
        for f in fn:
            if f.endswith('.tmp'):
                continue
            total += 1
            try:
                size += os.path.getsize(os.path.join(dp, f))
            except OSError:
                pass
    return {'dir': root, 'files': total, 'bytes': size}


def make_photo_thumb(data, th):
    # PIL 缩略图：EXIF 方向摆正 + RGB + 最长边缩到 th，输出 JPEG q=80。
    # NAS 环境可能无 PIL：函数内导入，任何异常返回 None（调用方回退原图字节）。
    try:
        from PIL import Image, ImageOps
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img)  # 手机照片按 EXIF 摆正方向
        if img.mode != 'RGB':
            img = img.convert('RGB')
        img.thumbnail((th, th))  # 等比缩放，最长边 ≤ th
        buf = io.BytesIO()
        img.save(buf, 'JPEG', quality=80)
        return buf.getvalue()
    except Exception:
        return None


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=WWWDIR, **kwargs)

    def end_headers(self):
        # /api/photo 与 /pic 字节流走浏览器长缓存（在 do_GET 里单独发 public, max-age=86400），
        # 其余响应仍 no-cache，保证设置与数据接口即时生效
        if getattr(self, 'path', '').split('?')[0] not in ('/api/photo',) \
                and not getattr(self, 'path', '').startswith('/pic/'):
            self.send_header('Cache-Control', 'no-cache')
        # CORS：允许 APK（file:// 来源 origin=null）与局域网内跨源页面访问
        self.send_header('Access-Control-Allow-Origin', '*')
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write('%s - %s\n' % (self.address_string(), fmt % args))

    def send_json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        # 预检请求：跨源 POST application/json 前浏览器/WebView 会先发 OPTIONS
        self.send_response(204)
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Max-Age', '86400')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def read_body(self):
        length = int(self.headers.get('Content-Length') or 0)
        if length <= 0 or length > MAX_BODY:
            return None
        return self.rfile.read(length)

    def do_GET(self):
        path = self.path.split('?')[0]
        if path == '/version.json':
            sync_installers()  # 手机热更新检查时顺带归档 www/apk 安装包（失败不影响响应）
        if path == '/api/data':
            with LOCK:
                state = load_state()
            return self.send_json(200, state)
        if path == '/api/file':
            return self.send_error(405)  # 文件上传仅 POST
        if path.startswith('/pic/'):
            # 统一文件服务：按相对路径回文件字节（客户端从 JSON 元数据取 relPath）
            rel = norm_photo_rel(path[len('/pic/'):])
            if not rel:
                return self.send_json(400, {'ok': False, 'err': "路径段不可含 '..'"})
            found = resolve_photo_path(file_root(), rel)
            if not found or not os.path.isfile(found):
                return self.send_json(404, {'ok': False, 'err': '文件不存在'})
            try:
                with open(found, 'rb') as f:
                    data = f.read()
            except OSError as e:
                return self.send_json(404, {'ok': False, 'err': str(e)})
            ctype = mimetypes.guess_type(found)[0] or 'application/octet-stream'
            self.send_response(200)
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'public, max-age=86400')
            self.end_headers()
            self.wfile.write(data)
            return None
        if path == '/api/debug':
            # 诊断数据落盘位置（应用文件区找不到 mini-family 目录时核对用）
            with LOCK:
                secs = load_state().get('sections') or {}
            scan = None
            from urllib.parse import urlparse as _uq, parse_qs as _pq
            if _pq(_uq(self.path).query).get('scan'):
                scan = scan_storage_dirs()
            _inst_dir = os.path.join(DATA_ROOT, 'installers')
            try:
                _installers = {n: os.path.getsize(os.path.join(_inst_dir, n))
                               for n in os.listdir(_inst_dir)}
            except OSError:
                _installers = {}
            return self.send_json(200, {
                'ok': True, 'app': APP, 'port': PORT,
                'version': '2.1.7', 'req_path': self.path,
                'trim_pkgvar': os.environ.get('TRIM_PKGVAR'),
                'trim_appdest': os.environ.get('TRIM_APPDEST'),
                'appshare_dir': APPSHARE_DIR,
                'data_root': DATA_ROOT, 'data_file': DATA_FILE,
                'data_root_detail': DATA_ROOT_DETAIL,
                'data_exists': os.path.exists(DATA_FILE),
                'data_size': os.path.getsize(DATA_FILE) if os.path.exists(DATA_FILE) else 0,
                'installers_dir': os.path.join(DATA_ROOT, 'installers'),
                'installers': _installers,
                'databak_dir': DATABAK_DIR,
                'databak': _bak_list(),
                'migrate_sources': [s for s in MIGRATE_FILES if os.path.exists(s) and os.path.abspath(s) != os.path.abspath(DATA_FILE)],
                'sections': len(secs),
                'pic': pic_stats(),
                'scan': scan,
            })
        if path == '/api/ota/check':
            # 检查 GitHub Release 新版本；断网时回退最近一次缓存结果
            try:
                return self.send_json(200, ota_check())
            except OTAError as e:
                extra = {'ok': False, 'err': str(e), 'code': e.code, 'stage': 'check'}
                if e.http:
                    extra['http'] = e.http
                if e.extra:
                    extra['detail'] = e.extra
                try:
                    with open(os.path.join(DATA_ROOT, 'ota_cache.json'), encoding='utf-8') as f:
                        cache = json.load(f)
                    cache['ok'] = False
                    cache['err'] = str(e)
                    cache['code'] = e.code
                    cache['stale'] = True
                    return self.send_json(200, cache)
                except Exception:
                    extra['stale'] = False
                    return self.send_json(200, extra)
            except Exception as e:
                try:
                    with open(os.path.join(DATA_ROOT, 'ota_cache.json'), encoding='utf-8') as f:
                        cache = json.load(f)
                    cache['ok'] = False
                    cache['err'] = str(e)
                    cache['stale'] = True
                    return self.send_json(200, cache)
                except Exception:
                    return self.send_json(200, {'ok': False, 'err': str(e), 'code': 'unknown'})
        if path == '/api/ota/state':
            st = ota_state()
            st.setdefault('local', local_web_version())
            return self.send_json(200, st)
        if path == '/api/ota/log':
            # 更新日志尾部（客户端「查看日志」展示）；path 供用户在 NAS 文件管理器定位
            log_path = os.path.join(DATA_ROOT, 'ota_update.log')
            try:
                with open(log_path, encoding='utf-8') as f:
                    lines = f.read().splitlines()
            except OSError:
                lines = []
            return self.send_json(200, {'ok': True, 'lines': lines[-120:], 'path': log_path})
        if path == '/api/weather':
            from urllib.parse import urlparse, parse_qs
            qs = parse_qs(urlparse(self.path).query)
            try:
                lat = float(qs.get('lat', [''])[0])
                lon = float(qs.get('lon', [''])[0])
            except (ValueError, IndexError):
                return self.send_json(400, {'ok': False, 'err': 'bad lat/lon'})
            try:
                return self.send_json(200, fetch_weather(lat, lon))
            except Exception as e:
                return self.send_json(502, {'ok': False, 'err': str(e)})
        if path == '/api/photos':
            # 照片书：列举相册目录一层（照片按名称排序、含毫秒时间戳/字节大小；子目录仅列名不递归）
            from urllib.parse import urlparse, parse_qs
            qs = parse_qs(urlparse(self.path).query)
            rel = norm_photo_rel(qs.get('dir', [''])[0])
            if rel is None:
                return self.send_json(400, {'ok': False, 'err': "路径段不可含 '..'"})
            try:
                limit = int(qs.get('limit', [''])[0])
            except ValueError:
                limit = 0
            if limit <= 0:
                limit = PHOTO_LIST_DEFAULT
            limit = min(limit, PHOTO_LIST_MAX)
            root = photos_root()
            got = list_photos(root, rel, limit)
            if got is None:
                return self.send_json(404, {'ok': False, 'err': '目录不存在或不可读'})
            dirs, photos = got
            return self.send_json(200, {'ok': True, 'root': root, 'dir': rel, 'dirs': dirs, 'photos': photos})
        if path == '/api/photo':
            # 照片书：单张照片原图/缩略图字节流；th 为最长边 1..2000，非法或缺省 → 原图
            from urllib.parse import urlparse, parse_qs
            qs = parse_qs(urlparse(self.path).query)
            rel = norm_photo_rel(qs.get('src', [''])[0])
            if not rel:
                return self.send_json(400, {'ok': False, 'err': "缺少 src 或路径段不可含 '..'"})
            try:
                th = int(qs.get('th', [''])[0])
            except ValueError:
                th = 0
            if not (1 <= th <= 2000):
                th = 0
            found = resolve_photo_path(photos_root(), rel)
            if not found or not os.path.isfile(found):
                return self.send_json(404, {'ok': False, 'err': '照片不存在'})
            try:
                with open(found, 'rb') as f:
                    data = f.read()
            except OSError as e:
                return self.send_json(404, {'ok': False, 'err': str(e)})
            ctype = mimetypes.guess_type(found)[0] or 'application/octet-stream'
            if th:
                thumb = make_photo_thumb(data, th)
                if thumb is not None:  # 无 PIL/不支持格式/失败 → 回退原图字节
                    data, ctype = thumb, 'image/jpeg'
            self.send_response(200)
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'public, max-age=86400')
            self.end_headers()
            self.wfile.write(data)
            return None
        return super().do_GET()

    def do_HEAD(self):
        # 照片/文件接口只读：非 GET（含 HEAD）一律 405；静态文件仍走基类
        p = self.path.split('?')[0]
        if p in ('/api/photos', '/api/photo', '/api/file') or p.startswith('/pic/'):
            return self.send_error(405)
        return super().do_HEAD()

    def do_POST(self):
        path = self.path.split('?')[0]
        if path in ('/api/photos', '/api/photo'):
            return self.send_error(405)  # 照片接口只读：仅 GET，其余方法 405
        if path == '/api/file':
            # 统一文件服务上传：?path=pic/<相对路径>，body=原始文件字节（不压缩不转码）
            from urllib.parse import urlparse, parse_qs
            qs = parse_qs(urlparse(self.path).query)
            rel = norm_photo_rel(qs.get('path', [''])[0])
            if not rel or not rel.startswith('pic/'):
                return self.send_json(400, {'ok': False, 'err': 'path 必须以 pic/ 开头'})
            data = self.read_body()
            if not data:
                return self.send_json(400, {'ok': False, 'err': 'bad body size'})
            try:
                full = save_file(rel, data)
            except Exception as e:
                return self.send_json(500, {'ok': False, 'err': str(e)})
            if not full:
                return self.send_json(400, {'ok': False, 'err': '扩展名不允许或路径非法'})
            return self.send_json(200, {'ok': True, 'path': rel, 'size': len(data)})
        if path == '/api/ota/apply':
            return self.send_json(200, ota_apply_async())
        if path == '/api/ota/cancel':
            # 取消进行中的更新：下载循环逐块检查取消标记；已下载部分保留供断点续传
            OTA_CANCEL.set()
            return self.send_json(200, {'ok': True, 'state': ota_state()})
        if path == '/api/ota/config':
            raw = self.read_body()
            if raw is None:
                return self.send_json(400, {'ok': False, 'err': 'bad body size'})
            try:
                payload = json.loads(raw.decode('utf-8'))
            except Exception as e:
                return self.send_json(400, {'ok': False, 'err': str(e)})
            return self.send_json(200, ota_save_cfg(payload))
        if path == '/api/migrate':
            return self.send_json(200, do_migrate())
        if path != '/api/data':
            self.send_error(404)
            return
        raw = self.read_body()
        if raw is None:
            return self.send_json(400, {'ok': False, 'err': 'bad body size'})
        try:
            payload = json.loads(raw.decode('utf-8'))
            sections = payload.get('sections')
            if not isinstance(sections, dict):
                raise ValueError('sections must be an object')
            clean = {}
            for name, s in sections.items():
                if isinstance(s, dict) and 'data' in s:
                    clean[str(name)] = {'ver': s.get('ver'), 'data': s.get('data')}
            if not clean:
                raise ValueError('no valid section')
        except Exception as e:
            return self.send_json(400, {'ok': False, 'err': str(e)})
        now = int(time.time() * 1000)
        with LOCK:
            state = load_state()
            bak = snapshot_before_import(state)  # 覆盖前自动留底
            seqs = {}
            for name, s in clean.items():
                prev = state['sections'].get(name, {})
                seq = int(prev.get('seq') or 0) + 1  # 服务器分配单调递增序号
                state['sections'][name] = {
                    'seq': seq,
                    'ts': now,
                    'ver': str(s.get('ver') or prev.get('ver') or ''),
                    'data': s.get('data')
                }
                seqs[name] = seq
            save_state(state)
        return self.send_json(200, {'ok': True, 'seqs': seqs, 'bak': bak})


if __name__ == '__main__':
    if '--selfcheck' in sys.argv:
        # OTA 服务端自热更前的试运行探针：只执行模块级代码（导入+目录探测），
        # 不绑端口不迁移数据；退出码 0 = 新 server.py 可以上线
        print('selfcheck ok', flush=True)
        sys.exit(0)
    migrate_legacy_data()
    migrate_legacy_baks()  # 旧散落数据快照归位 databak/（幂等）
    seed_ota_cfg()
    ota_recover_www()  # 断电兜底：www 缺失时从 www_bak 回滚
    _copied, _removed = sync_installers()
    if _copied or _removed:
        print('installers synced: +%s -%s' % (', '.join(_copied) or '-', ', '.join(_removed) or '-'),
              flush=True)
    httpd = ThreadingHTTPServer(('0.0.0.0', PORT), Handler)
    print('serving %s on port %d, data file: %s' % (WWWDIR, PORT, DATA_FILE), flush=True)
    httpd.serve_forever()
