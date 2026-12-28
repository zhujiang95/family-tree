#!/usr/bin/env python3
# 小家族 服务端：静态文件托管 + /api/data 共享数据接口。
# 家族数据统一落盘 data.json，浏览器/手机各端读写同一份，
# 解决 localStorage 按"设备+浏览器"隔离导致的数据不同步问题。
# 带 CORS 响应头与 OPTIONS 预检：APK 端（file:// 来源）配置服务器地址后可跨源访问。
import json
import os
import sys
import threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

BASEDIR = os.path.dirname(os.path.abspath(__file__))
# 网页目录：默认 server.py 所在目录（index.html 所在地），可用 TRIM_WWW 覆盖
WWWDIR = os.environ.get('TRIM_WWW') or BASEDIR
# 数据目录：默认 ./docker-data（Docker 卷映射点），可用 TRIM_PKGVAR 覆盖
PKGVAR = os.environ.get('TRIM_PKGVAR') or os.path.join(BASEDIR, 'docker-data')
DATA_FILE = os.path.join(PKGVAR, 'data.json')
PORT = int(os.environ.get('TRIM_SERVICE_PORT') or (sys.argv[1] if len(sys.argv) > 1 else 8093))
# 数据含照片 dataURL，上限放宽到 30MB
MAX_BODY = 30 * 1024 * 1024

APP_ID = 'mini-family'
LOCK = threading.Lock()


def load_payload():
    try:
        with open(DATA_FILE, 'r', encoding='utf-8') as f:
            payload = json.load(f)
        if isinstance(payload, dict) and payload.get('app') == APP_ID and isinstance(payload.get('data'), dict):
            return payload
    except Exception:
        pass
    return {'app': APP_ID, 'ver': '', 'ts': 0, 'data': {}}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=WWWDIR, **kwargs)

    def end_headers(self):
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

    def do_GET(self):
        if self.path.split('?')[0] == '/api/data':
            with LOCK:
                payload = load_payload()
            return self.send_json(200, payload)
        return super().do_GET()

    def do_POST(self):
        if self.path.split('?')[0] != '/api/data':
            self.send_error(404)
            return
        length = int(self.headers.get('Content-Length') or 0)
        if length <= 0 or length > MAX_BODY:
            return self.send_json(400, {'ok': False, 'err': 'bad body size'})
        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode('utf-8'))
            if not isinstance(payload.get('data'), dict):
                raise ValueError('data must be an object')
            # 数据服务与 App 一一对应：拒绝其他应用（如 web-calendar）推送，防止互相覆盖
            if payload.get('app') != APP_ID:
                raise ValueError('app must be ' + APP_ID)
        except Exception as e:
            return self.send_json(400, {'ok': False, 'err': str(e)})
        with LOCK:
            os.makedirs(PKGVAR, exist_ok=True)
            tmp = DATA_FILE + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f:
                json.dump(payload, f, ensure_ascii=False)
            os.replace(tmp, DATA_FILE)  # 原子替换，避免写一半被读到
        return self.send_json(200, {'ok': True})


if __name__ == '__main__':
    os.makedirs(PKGVAR, exist_ok=True)
    httpd = ThreadingHTTPServer(('0.0.0.0', PORT), Handler)
    print('serving %s on port %d, data file: %s' % (WWWDIR, PORT, DATA_FILE), flush=True)
    httpd.serve_forever()
