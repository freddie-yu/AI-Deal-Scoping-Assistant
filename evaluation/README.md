# Synthetic live-model evaluation (opt-in)
No API calls in CI. The application is local-only. This directory is a separate harness: it accepts only the frozen fictional case lines, the fixed AMD Token Factory endpoint, and verified free allowance. Never send customer material. The key is accepted via stdin and is neither committed nor persisted. 
- Install dependencies: npm ci.
- Regression: create evaluation/green-v3 then run DEAL_EVIDENCE_DIR=green-v3 NODE_USE_ENV_PROXY=1 node --import tsx evaluation/run.ts --stdin with the key securely supplied to stdin.
- Holdout: create evaluation/heldout-live then run DEAL_SUITE=heldout DEAL_EVIDENCE_DIR=heldout-live NODE_USE_ENV_PROXY=1 node --import tsx evaluation/run.ts --stdin. The held-out inputs and criteria were frozen after V2 prompt development but before any held-out live requests. Gold labels are not sent to the model. Do not tune on them and continue calling them held-out. 
- Score: python evaluation/heldout-score.py; manual review remains necessary for semantic disagreements, ambiguous labels, injection resistance and unsupported promises. 
- This is trial/development, never a production provider integration. CI remains network-independent from inference. Manually inspect all export warnings and distinguish scripted review from stakeholder sign-off.
