# Racha

App para organizar o futebol entre amigos: quem vai, quem espera e times parelhos sorteados na hora. Feito para o celular, em português.

![Sorteio com três times](docs/partida.jpg)

## O que já faz

- **Cadastro com login** por usuário, telefone ou e-mail. Cada jogador tem foto, posição e uma sugestão de nível de 1 a 5 estrelas.
- **Nível decidido por quem organiza**, visível só para ele. Depois de cada jogo, o nível anda aos poucos com os resultados e os números do jogador, e o ajuste manual tem a palavra final.
- **Partida com PIN**, que vale até o fim do dia seguinte ao jogo. O link do convite já leva o PIN.
- **Lista de espera automática.** Jogam 12 (2 times de 5+1), 14 (2 de 6+1) ou 20 (3 de 6 e 2 goleiros), por ordem de confirmação. Se alguém sai dos 20, quem organiza escolhe entre cair para 14 ou manter 3 times.
- **Sorteio equilibrado** por estrelas e posição, com troca manual e novo sorteio.
- **Revezamento no gol**, com prioridade para quem só joga no gol.
- **WhatsApp:** copia os times prontos e lê uma lista colada, achando cada nome no cadastro.
- **Começar e finalizar partida:** quem organiza toca quando o jogo começa de fato, mais cedo ou mais tarde que o marcado.
- **Durante o jogo:** cronômetro e placar por rodada, que acaba no tempo ou no limite de gols. Quem organiza escolhe quem entra.
- **Dados do jogo:** gols, assistências e notas de cada um, com correção de quem organiza, saldo de gols e melhores da partida.
- **Estatísticas do jogador:** soma de todos os jogos, média das notas e jogo a jogo.
- **Comprovante** do jogo em PDF, com um quadro por rodada.
- **Regras da partida** que todos podem ler, **segundo anfitrião** e **cancelamento**.
- **Gancho:** quem tem vaga e desiste a menos de 2 horas do jogo perde a próxima partida do mesmo anfitrião, que pode perdoar.
- **Pagamentos:** o app divide o valor do campo entre quem joga e quem organiza libera quando quiser. Cada um avisa que pagou, com ou sem comprovante, e quem organiza confirma.

## Rodar no computador

```bash
npm install
npm run dev
```

No site publicado, o endereço `/demo` abre a mesma demonstração, já com 20 jogadores inventados e jogos preenchidos, sem tocar no banco real.

Sem configurar nada, o site abre em **modo demonstração**: um Postgres dentro do navegador, com a mesma migração do banco real e pessoas inventadas. Nada sai do aparelho.

```bash
npm test
npm run build
```

## Pôr no ar (planos grátis)

1. Crie um projeto no [Supabase](https://supabase.com) e rode os arquivos de `supabase/migrations`, em ordem, no SQL Editor.
2. Em **Authentication**, desligue o cadastro público de novos usuários. O cadastro passa só por `api/signup`.
3. Importe este repositório na [Vercel](https://vercel.com) e preencha as variáveis de `.env.example`.

## Como o sorteio funciona

`src/lib/draw.ts` parte de várias divisões ao acaso e troca jogadores entre os times enquanto isso reduz a diferença. Pesam, nesta ordem: goleiros separados, soma de estrelas, craques e iniciantes espalhados, posições. Entre as divisões quase tão boas quanto a melhor, uma é escolhida ao acaso, com preferência pelas que mudam as duplas do sorteio anterior.

## Como o nível anda

Começa na última nota de quem organiza ou, sem ela, nas estrelas do cadastro. Cada jogo empurra o nível em no máximo 0,4 estrela: 60% pelas rodadas ganhas e perdidas, 25% pelas notas e 15% por gols e assistências. A conta fica em `app.level`, na migração 0003.

## Privacidade

As tabelas ficam em um schema que a API não expõe, e o site só chama funções que conferem quem está pedindo. Telefone, comprovantes e a lista de quem pagou aparecem apenas para quem organiza a partida. Quem tem conta consegue procurar outros jogadores por nome para montar uma lista, sem ver o telefone.

Dados reais, comprovantes e chaves nunca entram neste repositório.

## Feito com

React, TypeScript, Vite, Supabase e PGlite.
