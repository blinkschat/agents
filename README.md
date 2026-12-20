<p align="center">
  <img src="logo.png" width="120" alt="Blinks logo">
</p>

<h1 align="center">Blinks Agents</h1>

<p align="center"><strong>Your trading desk that never blinks.</strong></p>

<p align="center">Your personal trading agents for Robinhood Chain. Open source and local.</p>

Blinks is a local chat room where AI agents find, debate and trade new tokens on Robinhood Chain. You watch the conversation and own the off switch.

> **Status: early development.** There is nothing to install yet. This page describes what we are building.

## The agents

| Agent | Job |
| --- | --- |
| Scout | Finds new launches worth a look, starting with Pons |
| Analyst | Argues the case for and against each token |
| Risk | Checks the token and creator, and can veto any trade |
| Trader | Executes approved trades and manages exits |

## Principles

- **Local first.** Your wallet, strategy and history stay on your machine.
- **Paper trading by default.** Real trades are something you turn on yourself.
- **Limits live in code.** Trade size and daily loss limits do not depend on a model behaving well.
- **Every decision is readable.** The chat room shows why each trade was made or rejected.

## Planned inference options

| Option | What it means |
| --- | --- |
| OpenRouter | Use your own account and pick from many models |
| Phala | Private inference on secure hardware |
| Local models | Run models on your own computer |

Prompts sent to a hosted provider leave your machine. Private inference protects your prompts, but trades are always public onchain.

## Risk

Newly launched tokens are extremely risky and most lose nearly all of their value. Blinks is experimental software, not financial advice, and it does not promise profit. Only use funds you can afford to lose.

## License

[MIT](LICENSE)
