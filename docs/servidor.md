# Modo servidor

O ttyd fica num socket Unix e o nginx faz o HTTPS e o login. A senha não aparece em `ps` e não existe porta de terminal aberta, nem em loopback.

```
navegador ──HTTPS + Basic Auth──> nginx ──socket Unix──> ttyd ──> tmux ──> shell
```

Os exemplos usam o prefixo `/terminal`, o usuário `USUARIO` e nginx em container (gid 101). Ajuste ao seu caso. Tudo aqui é feito à mão; não há instalador para este modo.

## 1. Sessão tmux

```sh
sudo install -m 755 server/zterm-session /usr/local/bin/zterm-session
install -D -m 644 server/tmux.conf ~/.config/zterm/tmux.conf
```

## 2. ttyd no socket

1. Diretório do socket: copie `server/tmpfiles-ttyd.conf` para `/etc/tmpfiles.d/ttyd.conf`, ajuste usuário e gid, e rode `sudo systemd-tmpfiles --create /etc/tmpfiles.d/ttyd.conf`.
2. Opções do ttyd: use `server/ttyd.default.example` como `/etc/default/ttyd`.
3. O serviço precisa rodar como o seu usuário, não como root. Com o pacote do Ubuntu, crie `/etc/systemd/system/ttyd.service.d/override.conf`:

   ```ini
   [Service]
   User=USUARIO
   Group=USUARIO
   KillMode=process
   ```

   `KillMode=process` faz a sessão tmux sobreviver a um restart do ttyd.
4. `sudo systemctl daemon-reload && sudo systemctl restart ttyd`.

O socket precisa ficar com um grupo que o nginx consiga usar. O ttyd só consegue entregar o socket (`-U usuario:grupo`) a um grupo do qual o usuário faz parte. Com nginx em container, o que vale é o número do gid: o grupo do host com o mesmo gid do usuário `nginx` do container (101 na imagem oficial).

Confira: `ls -l /run/ttyd/ttyd.sock` deve mostrar `srw-rw----` com esse grupo.

## 3. Casca

Copie `web/` para onde o nginx serve arquivos estáticos (no exemplo, `/usr/share/nginx/html/terminal/web/`). Deixe `ttydBase: '../'` no `config.js`: a página fica em `/terminal/web/` e o ttyd em `/terminal/`.

## 4. nginx

1. Cole `server/nginx-location.conf` no bloco `server` HTTPS.
2. Com nginx em container, monte `/run/ttyd` (leitura e escrita) e a pasta do htpasswd (somente leitura).
3. Crie a senha: `sudo ZTERM_HTPASSWD=/caminho/terminal.htpasswd ZTERM_USER=USUARIO python3 server/zterm-passwd.py --apply`. O arquivo fica `root:101`, modo 640, com hash sha512-crypt.
4. `nginx -t` e recarregue.

A troca de senha depois usa o mesmo comando e não reinicia nada.

## Por que cada peça

- **Socket Unix em vez de `127.0.0.1`:** uma porta em loopback sem senha é alcançável por qualquer processo do host, inclusive containers em rede `host`.
- **`-O` no ttyd:** sem a senha do ttyd, é essa opção que impede outro site, aberto no seu navegador, de abrir o WebSocket do terminal.
- **`proxy_set_header Authorization ""`:** a senha não segue para o ttyd.
- **Login também em `= /terminal/web/`:** o navegador pede a senha ao abrir a página e a reutiliza no WebSocket.

## Verificação

- Sem senha: `curl -s -o /dev/null -w '%{http_code}' https://host/terminal/` responde `401`.
- `ss -ltn` não mostra a porta 7681.
- `ps aux | grep ttyd` não mostra senha.
- Abrir a página, rodar um comando, fechar a aba, abrir de novo: o shell é o mesmo.

## Sem senha (z-server-01)

Desde 13/12/2026 o `/terminal/` do z-server-01 não pede senha, a pedido do Hil. Quem abre tem o shell do usuário, com sudo.
Por isso o nginx só aceita a LAN e os aparelhos do Hil na tailnet, recusa o próprio servidor e recusa WebSocket de outra origem.
Para religar: descomente `auth_basic` no `nginx.conf` e no `nginx.conf.template` e recarregue o nginx.
