#!/usr/bin/env python3
"""Troca a senha Basic Auth do terminal web, guardada no htpasswd do nginx (modo servidor).

Uso: sudo ZTERM_HTPASSWD=/caminho/terminal.htpasswd ZTERM_USER=fulano python3 zterm-passwd.py --apply
Não reinicia nada: o nginx lê o arquivo a cada requisição.
"""
import getpass
import os
import subprocess
import sys

HTPASSWD = os.environ.get('ZTERM_HTPASSWD', '/etc/nginx/auth/terminal.htpasswd')
USER = os.environ.get('ZTERM_USER') or os.environ.get('SUDO_USER') or 'admin'
NGINX_GID = int(os.environ.get('ZTERM_NGINX_GID', '101'))

os.umask(0o077)
if sys.argv[1:] != ['--apply']:
    print('Simulação: use --apply para digitar a nova senha do /terminal.')
    raise SystemExit(0)
if os.geteuid() != 0 or not sys.stdin.isatty():
    raise SystemExit('Rode com sudo num terminal interativo.')

secret = getpass.getpass(f'Nova senha do /terminal ({USER}): ')
confirm = getpass.getpass('Repita a senha: ')
if secret != confirm or len(secret) < 12 or len(secret.encode()) > 72 or any(c in secret for c in '\x00\r\n'):
    raise SystemExit('Senhas diferentes ou inválidas; use 12 a 72 bytes. Nada alterado.')

digest = subprocess.run(['openssl', 'passwd', '-6', '-stdin'], input=secret.encode(),
                        capture_output=True, check=True).stdout.decode().strip()
tmp = HTPASSWD + '.new'
fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o640)
os.write(fd, f'{USER}:{digest}\n'.encode())
os.close(fd)
os.chown(tmp, 0, NGINX_GID)
os.chmod(tmp, 0o640)
os.replace(tmp, HTPASSWD)
print('Senha de /terminal atualizada. Nada foi reiniciado; o navegador vai pedir o login de novo.')
