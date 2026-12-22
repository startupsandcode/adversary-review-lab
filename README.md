# Adversary AI Review Lab

Compare three answers to the same question. Each model reviews the other two and cites the passages behind its criticism. If any review fails validation, the app declines to pick a winner.

## Quick start

Use Node.js 22 or newer. No npm install or API key is needed for the demo.

```sh
git clone https://github.com/startupsandcode/adversary-review-lab.git
cd adversary-review-lab
node server.js
```

Open [the local app](http://127.0.0.1:8768) and choose **Replay sample**. The fabricated reviews show how the app catches a calculation error. For your own prompts, use **Manual / paste answers** and follow the prompts to collect and score blinded reviews. Manual mode trusts the identities you supply.

## Optional live comparison

Copy `.env.example` to `.env`, set `AI_GATEWAY_API_KEY` to a budget-limited Vercel AI Gateway key, and restart the server. Shell variables take precedence. Keep the key and exported reports private. The server binds to loopback and has no production authentication. Do not expose it to the network.

Live comparisons use the following models in the [Vercel AI Gateway catalog](https://ai-gateway.vercel.sh/v1/models).

- NVIDIA `nvidia/nemotron-3.5-lightning-free`
- GPT-4o mini `openai/gpt-4o-mini`
- Reflection `reflection/beam-contributor`

**Synthetic testing only.** Live runs accept only the built-in sample prompt with an empty rubric. Use Replay sample to restore those inputs. NVIDIA and Reflection may retain or use prompts and responses for model improvement. Peer review shares each answer with the other two providers.

## Protocol
1. Three independent answers in parallel, max 1,800 output tokens each.
2. Three peer-review requests in parallel, each sees only its two peers. Candidate labels A/B hide the provider metadata but content can identify the model. Cyclic assignment gives each answer one first and one second appearance. Score criteria 30% accuracy, 25% completeness, 20% practicality, 15% evidence/uncertainty, 10% clarity. Subjective review scores are not calibrated probabilities.
3. Each judge sees numbered sentences such as `A01` and `B02`. Long sentences split into passages of at most 500 characters. Strengths and claim criticisms require a `sourceId` from that candidate. Omissions require `sourceId: null`, a specific issue and a fix. The app resolves IDs against the original answers for display and export. A missing, duplicate, unknown or cross-candidate citation, or a supplied quote field, invalidates both reviews from that judge and prevents a winner. No model can approve its own answer. Neither a quotation nor consensus proves truth.
4. Rank averages only if all answers are complete and each gets two valid reviews. Lead >=0.40/5 and top-two reviewer spreads <=1.0; any critical concern raised against the lead blocks recommendation. Ties, missing responses, schema errors and critical issues yield no winner. Fixed provisional thresholds, not statistically validated.
5. Show raw answers, pros/cons, critique quote, proposed fix, scores by criterion and review, uncertainty, provider-reported model metadata and usage if available. Export preserves the evidence. No additional independent fact-checking; for consequential queries verify sources.

## Tests

```sh
node --test tests/core.test.js
```

The offline suite uses mocked Gateway responses. One optional regression uses a private synthetic report and skips when `ADVERSARY_TEST_REPORT` is unset. Judge-only resume is restricted to that same fingerprinted report, which is excluded from this repository.

## Spend and verification
Before each live comparison the server uses the Gateway key to check [team availability](https://vercel.com/docs/ai-gateway/sdks-and-apis/rest-api#team-availability-annotations) and pricing without sending the prompt. HTTP access must be available and all three models must be eligible. Only [openai/gpt-4o-mini](https://vercel.com/ai-gateway/models/openai/gpt-4o-mini) can have nonzero rates. Standard input and output prices must be at most $0.15 and $0.60 per million tokens respectively. The other two models must still list zero rates. Missing models or unverifiable prices block the run. We recommend a $1 nonrenewing key budget in Vercel. The app cannot verify the key limit or remaining free credits. Usage may consume paid credits.

Each comparison makes up to six generation calls with no retries. Answers have 75 seconds and 1,800 output tokens each. All judges have 150 seconds. Nemotron gets 8,192 output tokens for judging. The other judges get 4,096 each. Incomplete responses are excluded and the report records `incomplete_details.reason` when available. Only one comparison runs at a time. Reasoning can count toward each output limit.

## License

[MIT](LICENSE)
