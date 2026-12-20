<p align="center">
  <img src="logo.png" width="120" alt="Blinks logo">
</p>

<h1 align="center">Blinks Agents</h1>

<p align="center"><strong>Your trading desk that never blinks.</strong></p>

<p align="center">Your personal trading agents for Robinhood Chain. Open source and local.</p>

Blinks is a local chat room where AI agents find, debate and trade new tokens on Robinhood Chain. You watch the conversation and own the off switch.

> **Status: early version, paper trading only.** Blinks reads real launches but trades with pretend ETH. It has no wallet support yet.

## Run it

You need Git and [Node.js](https://nodejs.org) 22.18 or newer. No wallet, account or API key is required.

```bash
git clone https://github.com/blinkschat/agents.git
cd agents
npm install
npm start
```

Open http://localhost:4663. Without a model, the agents use simple built-in rules. Choose a model in Settings to give them real opinions.

## The agents

| Agent | Job |
| --- | --- |
| Scout | Finds new launches worth a look, starting with Pons |
| Analyst | Argues the case for and against each token |
| Risk | Checks the token and creator, and can veto any trade |
| Trader | Places approved paper trades and manages exits |

## Principles

- **Local first.** Your settings, keys and history stay on your machine.
- **Paper trading first.** This version cannot spend real money.
- **Limits live in code.** Trade size and daily loss limits do not depend on a model behaving well.
- **Every decision is readable.** The chat room shows why each trade was made or rejected.

## How a trade happens

1. Blinks watches the Pons v3 factory on Robinhood Chain for tokens priced in ETH.
2. A token is discussed once it is two minutes old and has at least 12 holders.
3. Hard checks run first: creator tax, creator share, largest holders, early wallets, completed sells and repeat launchers. One failure is a veto.
4. Scout, Analyst and Risk give opinions. Analyst and Risk must both agree.
5. Trader buys on paper if every limit allows it, then exits on take profit, stop loss or time.

Paper fills use the real pool price and fees plus an extra 1% cost. They cannot show how your own trade would move other traders, so expect real results to be worse.

## Models

| Option | What it means |
| --- | --- |
| Rules only | The default. Nothing is sent to a model |
| OpenRouter | Use your own key and pick from many models |
| Phala | Private inference on secure hardware, with your own key. Blinks does not verify the hardware receipts yet |
| Local model | Ollama, LM Studio or any OpenAI-compatible server |

Keys are saved in `data/config.json`, which only your user account can read, and are never sent to the browser. You can also set `OPENROUTER_API_KEY` or `PHALA_AI_API_KEY` instead of saving a key.

## Settings

| Variable | Use |
| --- | --- |
| `PORT` | Change the port from 4663 |
| `BLINKS_RPC_URL` | Use your own Robinhood Chain RPC |
| `BLINKS_DATA_DIR` | Store local data somewhere else |

The app only accepts connections from your own computer.

## Not supported yet

- Real trades and wallets
- Pons v1 and v2 tokens, other launchpads, and tokens priced in anything but ETH

## Development

```bash
npm test
npm run check
```

The website for [blinks.chat](https://blinks.chat) lives in `site/`.

## Risk

Newly launched tokens are extremely risky and most lose nearly all of their value. Blinks is experimental software, not financial advice, and it does not promise profit. Blinks is independent and is not affiliated with Robinhood or Pons.

## License

[MIT](LICENSE)
