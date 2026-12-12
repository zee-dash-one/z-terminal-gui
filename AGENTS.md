# z-terminal

> **Antes de procurar nos docs: use `python3 zk find --q <termos>` (na raiz), não `grep -r`.** Depois
> `python3 zk show <id> --toc` e `python3 zk show <id> --section <âncora>`.

Projeto gerenciado pelo z-cockpit. As tarefas moram no cockpit, não em arquivos.

## Como trabalhar numa tarefa

1. Leia a tarefa: `curl -s http://127.0.0.1:9090/api/tasks/<id>` (o id vem no pedido). Contexto do projeto:
   `curl -s "http://127.0.0.1:9090/api/agent/context?project=z-terminal"`.
2. Trabalhe só nesta pasta. Teste antes do código quando houver código.
3. Documentação em português, em `.docs/` (um arquivo por assunto, com o cabeçalho de `.docs/INDEX.md`).
   Rode `python3 zk build && python3 zk validate` depois de mexer em `.docs/`.
4. Faça commit do que mudou (mensagem em inglês). Não faça push, deploy nem convite de bot sem pedido do Hil.
5. Para sugerir tarefas novas: `POST http://127.0.0.1:9090/api/tasks` com
   `Authorization: Bearer $(cat /etc/z-cockpit/agent-tokens/opencode.token)` e corpo
   `{"project": "z-terminal", "code": "10", "title": "...", "body": "objetivo e checklist", "depends_on": ["..."]}`.
   Entram como proposta; o Hil aprova.
6. Nunca grave senha, token ou chave em arquivo, log ou resposta.

O cockpit marca a tarefa como em andamento ao começar e como feita quando você termina sem erro.

## Sincronia com a main

Mantenha tudo atualizado e nivelado com a `main` da origin. Vale para qualquer agente.

- **Ao começar:** `git fetch` e confira se a `main` local está igual à `origin/main`. Se estiver atrás, atualize antes de editar.
- **Ao terminar:** o trabalho concluído é commitado e vai para a `main` na origin (push), sem esperar pedido. Não deixe commit só local nem branch pronta sem mesclar.
- **Árvore com alterações de outra pessoa:** não as inclua no seu commit nem as descarte. Trabalhe numa `git worktree` e integre pela `main`.
- **Exceções:** branch de trabalho em andamento e projeto que o Hil mandou não mesclar. Nesses casos, diga no relatório o que ficou fora da `main`.
