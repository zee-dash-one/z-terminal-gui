/* Configuração local da casca z-term: único arquivo que muda de uma máquina para outra.
 * ttydBase: caminho do ttyd relativo a esta página ("../" = um nível acima; "./" = mesma pasta).
 * title:    rótulo exibido até o shell informar o título (vazio = hostname da URL).
 * macros:   exemplos iniciais das gavetas (usados só quando ainda não há macros salvas no navegador).
 * Nunca coloque senha ou token aqui. */
window.ZTERM_CONFIG = {
  ttydBase: '../',
  title: '',
  macros: {
    left: [
      { name: 'ls -la', body: 'ls -la' },
      { name: 'git status', body: 'git status' },
      { name: 'htop', body: 'htop' },
      { name: 'df -h', body: 'df -h -x tmpfs -x overlay' },
      { name: 'limpar tela', body: '<C-l>' },
    ],
    right: [
      { name: 'free + uptime', body: 'free -h\nwait 300\nuptime' },
      { name: 'interromper (^C)', body: '<C-c>' },
      { name: 'sair do vim sem salvar', body: '<Esc>\n:q!' },
      { name: 'git log curto', body: 'git log --oneline -15' },
    ],
  },
};
