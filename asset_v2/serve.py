#!/usr/bin/env python3
"""
点云音乐可视化 — 本地开发服务器
用法: python serve.py
然后浏览器打开 http://localhost:8080
"""
import http.server
import os
import sys

PORT = 8080

class Handler(http.server.SimpleHTTPRequestHandler):
    """添加正确的 MIME 类型，支持音频和 PLY 文件"""

    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.wav': 'audio/wav',
        '.mp3': 'audio/mpeg',
        '.ogg': 'audio/ogg',
        '.ply': 'application/octet-stream',
        '.js':  'application/javascript',
        '.mjs': 'application/javascript',
        '.json': 'application/json',
        '.wasm': 'application/wasm',
    }

    def end_headers(self):
        # CORS headers (needed for ES modules & audio fetch)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        super().end_headers()

    def log_message(self, format, *args):
        # Cleaner log
        sys.stdout.write(f"  {args[0]}\n")


def main():
    # 切换到项目根目录 (music_and_vis/)
    # serve.py 在 asset/ 目录下, 需要回到上一级以便音频文件路径 ../xxx.wav 生效
    script_dir = os.path.dirname(os.path.abspath(__file__))
    project_root = os.path.dirname(script_dir)  # music_and_vis/
    os.chdir(project_root)

    print(f"""
╔══════════════════════════════════════════════════╗
║   点云音乐可视化 — Point Cloud Music Visualizer  ║
╠══════════════════════════════════════════════════╣
║                                                  ║
║   服务器已启动!                                   ║
║   请在浏览器中打开:                                ║
║                                                  ║
║   👉  http://localhost:{PORT}/asset/index.html       ║
║                                                  ║
║   按 Ctrl+C 停止服务器                             ║
║                                                  ║
║   项目根目录: {project_root:<29s}║
╚══════════════════════════════════════════════════╝
    """)

    with http.server.HTTPServer(('', PORT), Handler) as httpd:
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n服务器已停止")


if __name__ == '__main__':
    main()