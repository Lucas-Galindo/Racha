# Racha

App para organizar o futebol entre amigos: quem vai, quem espera e times parelhos sorteados na hora. Feito para o celular, em português.

![Sorteio com três times](docs/partida.jpg)

## O que já faz

- **Cadastro com login** por usuário, telefone ou e-mail. Cada jogador tem foto, posição e uma sugestão de nível de 1 a 5 estrelas.
- **Nível decidido por quem organiza**, visível só para ele e lembrado nas próximas partidas.
- **Partida com PIN**, que vale até o fim do dia seguinte ao jogo. O link do convite já leva o PIN.
- **Lista de espera automática.** Jogam 12 (2 times de 5+1), 14 (2 de 6+1) ou 20 (3 de 6 e 2 goleiros), por ordem de confirmação. Se alguém sai dos 20, quem organiza escolhe entre cair para 14 ou manter 3 times.
- **Sorteio equilibrado** por estrelas e posição, com troca manual e novo sorteio.
- **Revezamento no gol**, com prioridade para quem só joga no gol.
- **WhatsApp:** copia os times prontos e lê uma lista colada, achando cada nome no cadastro.

Próximas etapas: valor por pessoa e comprovantes, resultados e estatísticas, e sorteio que usa o histórico.

## Rodar no computador

```bash
npm install
npm run dev
```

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

## Privacidade

As tabelas ficam em um schema que a API não expõe, e o site só chama funções que conferem quem está pedindo. Telefone aparece apenas para quem organiza a partida. Quem tem conta consegue procurar outros jogadores por nome para montar uma lista, sem ver o telefone.

Dados reais, comprovantes e chaves nunca entram neste repositório.

## Feito com

React, TypeScript, Vite, Supabase e PGlite.
