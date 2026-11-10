# z-terminal

Terminal do seu Linux no navegador, pensado para celular, com cara de monitor de fósforo.

É uma casca web (HTML/JS/CSS, sem framework) em cima do [ttyd](https://github.com/tsl0922/ttyd): a página usa xterm.js e fala direto com o WebSocket do ttyd. O shell é o seu, com o seu usuário.

## O que tem

- **Barra de teclas acima do teclado do celular**, em 3 páginas: `ESC TAB CTRL ALT < v ^ > | ~ / -`, depois `HOME END PGUP PGDN ^C ^D ^Z ^L ^R ^A DEL INS`, depois `F1–F12`.
- **CTRL e ALT que não atrapalham:** um toque arma, outro cancela. Armado, a próxima letra é capturada e aparece num aviso (`^C  ENTER envia · CTRL cancela`). Enter ou toque no aviso envia. Se você digitar uma segunda letra, ele entende que você mudou de ideia e manda o texto normal.
- **Duas gavetas de macros** (`M1` e `M2`): comandos ou sequências editáveis, salvos no navegador, com exportar/importar em JSON.
- **Confirmação antes de macros perigosas** (`reboot`, `docker stop`, `systemctl restart`, `rm -rf`…).
- **Sessão que não se perde:** com tmux, fechar a aba ou perder a rede não mata o shell. Ao voltar, você cai no mesmo lugar.
- **Visual:** temas verde (P1), âmbar (P3) e branco (P4); brilho, scanlines e curvatura desligáveis.
- Reconexão automática, copiar/colar, tamanho da fonte por botão ou pinça, instalável na tela inicial.
- Sem CDN: xterm.js e fontes vão junto, em `web/vendor/`.

## Instalação simples (um computador, um usuário)

Precisa de `ttyd`, `python3` e, para a sessão persistente, `tmux`:

```sh
sudo apt install ttyd tmux python3      # Debian/Ubuntu
git clone <este repositório> z-terminal && cd z-terminal
./install.sh
```

O instalador não usa sudo. Ele:

1. copia a casca para `~/.local/share/z-terminal` e gera um arquivo único (`dist/index.html`);
2. pede a senha do login web (digitada sem eco, mínimo 12 caracteres);
3. cria o serviço `z-terminal` do seu usuário (`systemctl --user`), com o ttyd servindo a casca.

Depois é abrir `http://127.0.0.1:7681/`.

| Opção | Para quê |
|---|---|
| `--port N` | outra porta (padrão 7681) |
| `--listen IP` | outro endereço de escuta (padrão `127.0.0.1`) |
| `--user NOME` | usuário do login web (padrão: o seu) |
| `--no-service` | só copia os arquivos e mostra o comando do ttyd |
| `--uninstall` | para o serviço e remove o que foi instalado |

Para o serviço subir no boot sem você fazer login: `sudo loginctl enable-linger $USER`.

### Acesso pelo celular

Por padrão o terminal só responde no próprio computador. Para usar do celular:

- **Recomendado:** [Tailscale](https://tailscale.com/). Com o serviço em `127.0.0.1`, rode `tailscale serve --bg 7681` e abra o endereço HTTPS que ele mostrar.
- **Rede local direta:** `./install.sh --listen 0.0.0.0`. A conexão é HTTP sem criptografia: a senha e tudo o que você digita passam em claro pela rede. Só use em rede em que você confia.

### Limites do modo simples

- A senha fica em `~/.config/zterm/ttyd.env` (só você lê), mas aparece na linha de comando do ttyd: outros usuários do mesmo computador conseguem vê-la com `ps`. Num PC só seu, tudo bem. Em máquina compartilhada ou servidor, use o modo servidor.
- Quem entra no terminal web tem o seu shell, com tudo o que o seu usuário pode fazer (inclusive `sudo`, se você tiver). Trate a senha como a senha da máquina.

## Modo servidor (nginx na frente)

Para servidor: o ttyd escuta num socket Unix, sem porta de rede e sem senha na linha de comando, e o nginx cuida do HTTPS e do login. Passo a passo em [docs/servidor.md](docs/servidor.md).

## Configuração

- `web/config.js`: caminho do ttyd relativo à página (`ttydBase`), título e macros iniciais. É o único arquivo que muda de uma máquina para outra.
- `~/.config/zterm/tmux.conf`: tmux "invisível" (sem barra, rolagem pelo próprio navegador). O instalador não sobrescreve se já existir.
- Macros, tema e fonte ficam no `localStorage` de cada navegador.

Formato de macro, um passo por linha: texto (recebe Enter), tecla (`<C-c>`, `<Esc>`, `<Tab>`, `<Up>`…) ou `wait 500`. Há a opção "enviar sem Enter final", para revisar antes de rodar.

## Estrutura

```
install.sh              instalador do modo simples
web/                    a casca (index.html, app.js, style.css, config.js, vendor/)
web/build.py            gera dist/index.html (arquivo único, para `ttyd -I`)
server/zterm-session    abre ou retoma a sessão tmux
server/tmux.conf        configuração do tmux para o terminal web
server/                 exemplos do modo servidor (nginx, ttyd, tmpfiles, troca de senha)
docs/servidor.md        passo a passo do modo servidor
```

## Sessão tmux

O terminal usa um servidor tmux próprio (`-L zterm`), separado do seu tmux normal.

- Ver: `tmux -L zterm ls`
- Encerrar: `exit` dentro do terminal, ou `tmux -L zterm kill-server`
- A sessão não sobrevive a um reboot.
- Celular e computador entram na mesma sessão.

## Terceiros

`web/vendor/` traz xterm.js 5.5.0 e os addons fit e web-links (licença MIT) e as fontes VT323 e IBM Plex Mono (SIL Open Font License). Os hashes estão em `web/vendor/SHA256SUMS`.

## Estado

Testado com ttyd 1.7.7 no Ubuntu, em Chromium (celular e desktop). O `install.sh` teve a cópia de arquivos, o arquivo único e a sessão persistente testados; a criação do serviço `systemctl --user` ainda não foi exercitada numa máquina limpa.
