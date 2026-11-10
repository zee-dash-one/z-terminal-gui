#!/usr/bin/env bash
# z-terminal: instalador do modo simples (um usuário, sem nginx).
# O próprio ttyd serve a casca (arquivo único) e pede usuário e senha.
# Não usa sudo e não instala pacotes: só copia arquivos para o HOME e cria um serviço systemd do usuário.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT=7681
LISTEN=127.0.0.1
LOGIN="${USER:-$(id -un)}"
SERVICE=1
ACTION=install

usage() {
  cat <<'EOF'
Uso: ./install.sh [opções]

  --port N         porta do ttyd (padrão 7681)
  --listen IP      endereço de escuta (padrão 127.0.0.1; veja o README antes de abrir na rede)
  --user NOME      usuário do login web (padrão: seu usuário)
  --no-service     só copia os arquivos e mostra o comando; não cria o serviço nem pede senha
  --uninstall      para o serviço e remove os arquivos instalados (mantém ~/.config/zterm/tmux.conf)
  -h, --help       esta ajuda
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --listen) LISTEN="$2"; shift 2 ;;
    --user) LOGIN="$2"; shift 2 ;;
    --no-service) SERVICE=0; shift ;;
    --uninstall) ACTION=uninstall; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Opção desconhecida: $1" >&2; usage >&2; exit 2 ;;
  esac
done

DATA="${XDG_DATA_HOME:-$HOME/.local/share}/z-terminal"
CONF="${XDG_CONFIG_HOME:-$HOME/.config}/zterm"
BIN="$HOME/.local/bin"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT="$UNIT_DIR/z-terminal.service"

if [ "$ACTION" = uninstall ]; then
  systemctl --user disable --now z-terminal.service 2>/dev/null || true
  rm -f "$UNIT" "$CONF/ttyd.env" "$BIN/zterm-session"
  rm -rf "$DATA"
  systemctl --user daemon-reload 2>/dev/null || true
  echo "Removido. A sessão tmux, se existir, continua: tmux -L zterm kill-server"
  exit 0
fi

missing=()
command -v ttyd >/dev/null 2>&1 || missing+=(ttyd)
command -v python3 >/dev/null 2>&1 || missing+=(python3)
if [ ${#missing[@]} -gt 0 ]; then
  echo "Falta instalar: ${missing[*]}" >&2
  echo "  Debian/Ubuntu: sudo apt install ttyd tmux python3" >&2
  echo "  Fedora:        sudo dnf install ttyd tmux python3" >&2
  echo "  Arch:          sudo pacman -S ttyd tmux python" >&2
  exit 1
fi
command -v tmux >/dev/null 2>&1 || echo "Aviso: tmux não encontrado. O terminal funciona, mas a sessão não persiste ao reconectar."

case "$PORT" in ''|*[!0-9]*) echo "Porta inválida: $PORT" >&2; exit 2 ;; esac
case "$LOGIN" in ''|*[:\"\\\ ]*) echo "Usuário inválido (sem espaço, ':', '\"' ou '\\')." >&2; exit 2 ;; esac

mkdir -p "$DATA" "$CONF" "$BIN"
rm -rf "$DATA/web"
cp -R "$HERE/web" "$DATA/web"
python3 "$DATA/web/build.py" --ttyd-base ./ --out "$DATA/dist/index.html" >/dev/null
install -m 755 "$HERE/server/zterm-session" "$BIN/zterm-session"
[ -f "$CONF/tmux.conf" ] || install -m 644 "$HERE/server/tmux.conf" "$CONF/tmux.conf"
TTYD="$(command -v ttyd)"

if [ "$SERVICE" = 0 ]; then
  echo "Arquivos instalados em $DATA. Para rodar à mão (troque a senha):"
  echo "  $TTYD -i $LISTEN -p $PORT -W -O -c '$LOGIN:SENHA' -I $DATA/dist/index.html $BIN/zterm-session"
  exit 0
fi

if [ ! -t 0 ]; then
  echo "Rode num terminal interativo: a senha é digitada sem eco." >&2
  exit 1
fi
printf 'Senha do terminal web para "%s" (mínimo 12 caracteres): ' "$LOGIN"
IFS= read -rs PASS; echo
printf 'Repita a senha: '
IFS= read -rs PASS2; echo
if [ "$PASS" != "$PASS2" ] || [ ${#PASS} -lt 12 ]; then
  echo "Senhas diferentes ou curtas demais. Nada foi configurado." >&2; exit 1
fi
case "$PASS" in *[\"\\]*) echo "A senha não pode conter aspas duplas nem barra invertida." >&2; exit 1 ;; esac

( umask 077; printf 'ZTERM_CRED="%s:%s"\n' "$LOGIN" "$PASS" > "$CONF/ttyd.env" )
unset PASS PASS2

mkdir -p "$UNIT_DIR"
cat > "$UNIT" <<EOF
[Unit]
Description=z-terminal (ttyd com casca web)
After=network.target

[Service]
EnvironmentFile=$CONF/ttyd.env
ExecStart=$TTYD -i $LISTEN -p $PORT -W -O -c \${ZTERM_CRED} -I $DATA/dist/index.html $BIN/zterm-session
KillMode=process
Restart=on-failure

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable z-terminal.service >/dev/null 2>&1 || true
systemctl --user restart z-terminal.service
sleep 1
if systemctl --user is-active --quiet z-terminal.service; then
  echo "Pronto: http://$LISTEN:$PORT/  (usuário: $LOGIN)"
  echo "Para iniciar no boot sem precisar fazer login: sudo loginctl enable-linger $(id -un)"
else
  echo "O serviço não subiu. Veja: journalctl --user -u z-terminal -n 30" >&2
  exit 1
fi
