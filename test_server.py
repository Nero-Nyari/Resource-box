import http.server
import os
import sys
import urllib.parse
import subprocess
import json
import cgi
import tempfile
import shutil
import ctypes
import mimetypes
import threading
import time

# Async scan state
_scan_state = {'status': 'idle', 'started': 0, 'result': None}
_scan_lock = threading.Lock()

class UnicodeHTTPHandler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        path = path.split('?', 1)[0]
        path = path.split('#', 1)[0]
        path = urllib.parse.unquote(path, encoding='utf-8')
        path = path.replace('\\', '/')
        words = path.split('/')
        words = [w for w in words if w]
        base = os.getcwd()
        for word in words:
            if word in (os.curdir, os.pardir):
                continue
            base = os.path.join(base, word)
        return base

    def send_head(self):
        """处理 GET/HEAD 请求，显式支持 Range 请求以实现视频跳转"""
        path = self.translate_path(self.path)
        if os.path.isdir(path):
            index = os.path.join(path, 'index.html')
            if os.path.exists(index):
                path = index
            else:
                return None
        if not os.path.isfile(path):
            self.send_error(404, 'File not found')
            return None
        ctype = mimetypes.guess_type(path)[0] or 'application/octet-stream'
        fsize = os.path.getsize(path)
        f = open(path, 'rb')
        range_header = self.headers.get('Range')
        if range_header and range_header.startswith('bytes='):
            try:
                range_spec = range_header[6:]
                start_str, end_str = range_spec.split('-')
                start = int(start_str) if start_str else 0
                end = int(end_str) if end_str else fsize - 1
                if start >= fsize or end >= fsize or start > end:
                    self.send_response(416)
                    self.send_header('Content-Type', 'text/plain')
                    self.send_header('Content-Range', 'bytes */%d' % fsize)
                    self.end_headers()
                    f.close()
                    return None
                f.seek(start)
                length = end - start + 1
                self.send_response(206)
                self.send_header('Content-Type', ctype)
                self.send_header('Content-Length', str(length))
                self.send_header('Content-Range', 'bytes %d-%d/%d' % (start, end, fsize))
                self.send_header('Accept-Ranges', 'bytes')
                self.end_headers()
                return f
            except (ValueError, TypeError):
                pass
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(fsize))
        self.send_header('Accept-Ranges', 'bytes')
        self.end_headers()
        return f

    def do_GET(self):
        if self.path == '/api/explanation-list':
            try:
                explanation_dir = os.path.join(os.getcwd(), 'explanation')
                files = []
                if os.path.isdir(explanation_dir):
                    for name in sorted(os.listdir(explanation_dir)):
                        if name.lower().endswith('.md'):
                            full = os.path.join(explanation_dir, name)
                            if os.path.isfile(full):
                                files.append({
                                    'name': name,
                                    'size': os.path.getsize(full),
                                    'modified': __import__('datetime').datetime.fromtimestamp(
                                        os.path.getmtime(full)
                                    ).strftime('%Y-%m-%d %H:%M:%S')
                                })
                body = json.dumps(files, ensure_ascii=False).encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except Exception as e:
                body = json.dumps({'error': str(e)}).encode('utf-8')
                self.send_response(500)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.end_headers()
                self.wfile.write(body)
            return
        if self.path == '/api/folder-tree':
            try:
                root = os.getcwd()
                skip = {'index.html', 'style.css', 'app.js', 'generate.bat', 'filelist.js', 'scan.ps1', 'test_server.py'}
                tree = self._build_folder_tree(root, root, skip)
                body = json.dumps(tree, ensure_ascii=False).encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except Exception as e:
                body = json.dumps({'error': str(e)}).encode('utf-8')
                self.send_response(500)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.end_headers()
                self.wfile.write(body)
            return
        if self.path == '/scan-status':
            try:
                with _scan_lock:
                    status = _scan_state['status']
                    result = _scan_state['result']
                    started = _scan_state['started']
                elapsed = time.time() - started if started else 0
                body = json.dumps({
                    'status': status,
                    'result': result,
                    'elapsed': round(elapsed, 1)
                }, ensure_ascii=False).encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except Exception as e:
                body = json.dumps({'error': str(e)}).encode('utf-8')
                self.send_response(500)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.end_headers()
                self.wfile.write(body)
            return
        super().do_GET()

    def _build_folder_tree(self, base, current, skip):
        name = os.path.basename(current) if current != base else 'root'
        rel = os.path.relpath(current, base).replace('\\', '/') if current != base else ''
        node = {'name': name, 'path': rel, 'children': [], 'isDir': True}
        try:
            entries = sorted(os.listdir(current), key=lambda e: (not os.path.isdir(os.path.join(current, e)), e.lower()))
            for entry in entries:
                full = os.path.join(current, entry)
                if entry in skip or entry.startswith('.'):
                    continue
                if os.path.isdir(full):
                    child = self._build_folder_tree(base, full, skip)
                    if child['children'] or True:
                        node['children'].append(child)
        except PermissionError:
            pass
        return node

    def do_POST(self):
        if self.path == '/launch':
            length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(length)
            try:
                data = json.loads(body.decode('utf-8'))
                file_path = data.get('path', '')
                if not file_path or not os.path.isfile(file_path):
                    self.send_response(400)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': '文件不存在'}).encode('utf-8'))
                    return
                subprocess.Popen([file_path], cwd=os.path.dirname(file_path))
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'ok': True}).encode('utf-8'))
            except Exception as e:
                self.send_response(500)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'ok': False, 'error': str(e)}).encode('utf-8'))
            return
        if self.path == '/rename':
            length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(length)
            try:
                data = json.loads(body.decode('utf-8'))
                old_path = data.get('oldPath', '')
                new_name = data.get('newName', '')
                if not old_path or not new_name:
                    self.send_response(400)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': '参数不完整'}).encode('utf-8'))
                    return
                if not os.path.isfile(old_path):
                    self.send_response(400)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': '源文件不存在'}).encode('utf-8'))
                    return
                dir_path = os.path.dirname(old_path)
                new_path = os.path.join(dir_path, new_name)
                if os.path.exists(new_path) and os.path.normpath(old_path) != os.path.normpath(new_path):
                    self.send_response(409)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': '目标文件已存在'}).encode('utf-8'))
                    return
                os.rename(old_path, new_path)
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'ok': True, 'newPath': new_path}).encode('utf-8'))
            except Exception as e:
                self.send_response(500)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'ok': False, 'error': str(e)}).encode('utf-8'))
            return
        if self.path == '/upload':
            try:
                content_type = self.headers.get('Content-Type', '')
                if 'multipart/form-data' not in content_type:
                    self.send_response(400)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': '需要 multipart/form-data'}).encode('utf-8'))
                    return
                form = cgi.FieldStorage(
                    fp=self.rfile,
                    headers=self.headers,
                    environ={
                        'REQUEST_METHOD': 'POST',
                        'CONTENT_TYPE': content_type,
                    }
                )
                target_dir = form.getvalue('dir', '')
                root = os.getcwd()
                if target_dir:
                    dest = os.path.join(root, target_dir)
                else:
                    dest = root
                dest = os.path.normpath(dest)
                if not dest.startswith(os.path.normpath(root)):
                    self.send_response(403)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': '禁止访问根目录之外'}).encode('utf-8'))
                    return
                if not os.path.isdir(dest):
                    os.makedirs(dest, exist_ok=True)
                uploaded = []
                for item in form.list:
                    if item.filename:
                        safe_name = os.path.basename(item.filename)
                        file_path = os.path.join(dest, safe_name)
                        with open(file_path, 'wb') as f:
                            f.write(item.file.read())
                        uploaded.append(safe_name)
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'ok': True, 'files': uploaded}).encode('utf-8'))
            except Exception as e:
                self.send_response(500)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'ok': False, 'error': str(e)}).encode('utf-8'))
            return
        if self.path == '/rescan':
            try:
                root = os.getcwd()
                ps1_path = os.path.join(root, 'scan.ps1')
                if not os.path.isfile(ps1_path):
                    self.send_response(404)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': 'scan.ps1 不存在'}).encode('utf-8'))
                    return
                result = subprocess.run(
                    ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1_path, '-root', root],
                    capture_output=True, text=True, timeout=30
                )
                filelist_path = os.path.join(root, 'filelist.js')
                if os.path.isfile(filelist_path):
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': True}).encode('utf-8'))
                else:
                    self.send_response(500)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': '扫描失败'}).encode('utf-8'))
            except Exception as e:
                self.send_response(500)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'ok': False, 'error': str(e)}).encode('utf-8'))
            return
        if self.path == '/scan-async':
            with _scan_lock:
                if _scan_state['status'] == 'running':
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': '扫描正在进行中'}).encode('utf-8'))
                    return
                _scan_state['status'] = 'running'
                _scan_state['started'] = time.time()
                _scan_state['result'] = None
            def _run_scan():
                try:
                    root = os.getcwd()
                    ps1_path = os.path.join(root, 'scan.ps1')
                    if not os.path.isfile(ps1_path):
                        with _scan_lock:
                            _scan_state['status'] = 'done'
                            _scan_state['result'] = {'ok': False, 'error': 'scan.ps1 不存在'}
                        return
                    result = subprocess.run(
                        ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1_path, '-root', root],
                        capture_output=True, text=True, timeout=60
                    )
                    filelist_path = os.path.join(root, 'filelist.js')
                    with _scan_lock:
                        if os.path.isfile(filelist_path):
                            _scan_state['status'] = 'done'
                            _scan_state['result'] = {'ok': True}
                        else:
                            _scan_state['status'] = 'done'
                            _scan_state['result'] = {'ok': False, 'error': '扫描失败，filelist.js 未生成'}
                except subprocess.TimeoutExpired:
                    with _scan_lock:
                        _scan_state['status'] = 'done'
                        _scan_state['result'] = {'ok': False, 'error': '扫描超时（超过60秒）'}
                except Exception as e:
                    with _scan_lock:
                        _scan_state['status'] = 'done'
                        _scan_state['result'] = {'ok': False, 'error': str(e)}
            t = threading.Thread(target=_run_scan, daemon=True)
            t.start()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps({'ok': True}).encode('utf-8'))
            return
        if self.path == '/delete':
            length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(length)
            try:
                data = json.loads(body.decode('utf-8'))
                file_path = data.get('path', '')
                if not file_path:
                    self.send_response(400)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': '参数不完整'}).encode('utf-8'))
                    return
                root = os.getcwd()
                full_path = os.path.normpath(os.path.join(root, file_path))
                if not full_path.startswith(os.path.normpath(root)):
                    self.send_response(403)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': '禁止访问根目录之外'}).encode('utf-8'))
                    return
                if not os.path.exists(full_path):
                    self.send_response(404)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': '文件不存在'}).encode('utf-8'))
                    return
                if os.path.isfile(full_path):
                    os.remove(full_path)
                elif os.path.isdir(full_path):
                    shutil.rmtree(full_path)
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'ok': True}).encode('utf-8'))
            except Exception as e:
                self.send_response(500)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'ok': False, 'error': str(e)}).encode('utf-8'))
            return
        if self.path == '/export':
            length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(length)
            try:
                data = json.loads(body.decode('utf-8'))
                files = data.get('files', [])
                if not files:
                    self.send_response(400)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': '未选择要导出的文件'}).encode('utf-8'))
                    return
                # Use tkinter to show native folder picker dialog
                try:
                    import tkinter as tk
                    from tkinter import filedialog
                    root = tk.Tk()
                    root.withdraw()
                    root.attributes('-topmost', True)
                    dest_dir = filedialog.askdirectory(title='选择导出目标位置')
                    root.destroy()
                except Exception:
                    dest_dir = ''
                if not dest_dir:
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({'ok': False, 'error': '未选择目标位置'}).encode('utf-8'))
                    return
                os.makedirs(dest_dir, exist_ok=True)
                root_dir = os.getcwd()
                copied = 0
                errors = []
                for item in files:
                    name = item.get('name', '')
                    rel_path = item.get('path', '')
                    if not rel_path:
                        errors.append({'file': name, 'reason': '路径无效'})
                        continue
                    src = os.path.normpath(os.path.join(root_dir, rel_path))
                    if not src.startswith(os.path.normpath(root_dir)):
                        errors.append({'file': name, 'reason': '禁止访问根目录之外'})
                        continue
                    if not os.path.isfile(src):
                        errors.append({'file': name, 'reason': '源文件不存在'})
                        continue
                    dest = os.path.join(dest_dir, name)
                    # Handle name conflict by appending counter
                    if os.path.exists(dest) and os.path.normpath(src) != os.path.normpath(dest):
                        base, ext = os.path.splitext(name)
                        counter = 1
                        while os.path.exists(dest):
                            dest = os.path.join(dest_dir, f'{base} ({counter}){ext}')
                            counter += 1
                    try:
                        shutil.copy2(src, dest)
                        copied += 1
                    except PermissionError:
                        errors.append({'file': name, 'reason': '权限不足，无法写入目标位置'})
                    except Exception as e:
                        errors.append({'file': name, 'reason': str(e)})
                result = {'ok': True, 'copied': copied, 'total': len(files), 'destDir': dest_dir}
                if errors:
                    result['errors'] = errors
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps(result, ensure_ascii=False).encode('utf-8'))
            except Exception as e:
                self.send_response(500)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'ok': False, 'error': str(e)}).encode('utf-8'))
            return
        self.send_response(404)
        self.end_headers()

    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    server = http.server.HTTPServer(('0.0.0.0', port), UnicodeHTTPHandler)
    print(f'Unicode HTTP Server running on http://0.0.0.0:{port}')
    server.serve_forever()
