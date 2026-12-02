# Join Quest

Join Quest is a gamified React + TypeScript web app for teaching data science students how SQL-style table relationships translate into real `pandas` work in Python.

Students play as an analyst answering stakeholder requests across:

- e-commerce operations
- HR analytics
- school analytics

The app teaches:

- SQL-to-pandas loading with `pd.read_sql(...)`
- join keys and relationship reasoning
- `merge()` with practical inner vs left join choices
- grouped summaries and multi-table business questions
- analyst-style interpretation after the code runs

## Experience

Each mission includes:

- a business request panel with why the question matters
- an interactive table explorer with schema, sample rows, and key hints
- a relationship map for join planning
- a Python editor powered by a Pyodide worker
- output previews for `merged` and `result`
- interpretation prompts, hints, and scoring

Progress is saved locally in the browser with unlocks, best scores, attempts, and hint usage.

## Stack

- React 19
- Vite
- TypeScript
- React Router
- CodeMirror 6
- Pyodide in a dedicated Web Worker
- Vitest + Testing Library
- Playwright smoke script

## Run locally

```bash
npm install
npm run dev
```

Open the local Vite URL and start with `Boot the Warehouse Feed`.

## Scripts

```bash
npm run build
npm run lint
npm run test:run
npm run test:e2e
```

`test:e2e` runs a browser smoke flow that opens the onboarding mission, waits for Pyodide to initialize, grades the mission, and checks the progress screen.

## Deploy to Cloud Run

Join Quest is a static Vite SPA, so production deploys use `nginx` to serve the built files with an SPA fallback for React Router routes.

### Local container check

```bash
docker build --platform linux/amd64 -t join-quest .
docker run --rm -p 127.0.0.1:8080:8080 join-quest
```

In another terminal, run the browser smoke test against the container:

```bash
npm ci
npx playwright install chromium
JOIN_QUEST_BASE_URL=http://127.0.0.1:8080 npm run test:e2e
```

### One-time Google Cloud setup

Choose a Google Cloud project with billing enabled and set its values locally.

```bash
export PROJECT_ID="YOUR_PROJECT_ID"
export PROJECT_NUMBER="YOUR_PROJECT_NUMBER"
export REGION="us-central1"
export REPOSITORY_NAME="join-quest"
export SERVICE_NAME="join-quest"
export SERVICE_ACCOUNT_NAME="github-cloud-run-deployer"
export GITHUB_ORG="dhar174"
export GITHUB_REPO="Insight-Hunter-EDA-Detective"
export GITHUB_OWNER_ID="5241499"
export GITHUB_REPO_ID="1186651870"
export GITHUB_DEPLOY_WORKFLOW_REF="${GITHUB_ORG}/${GITHUB_REPO}/.github/workflows/deploy-cloud-run.yml@refs/heads/main"
```

Enable the required APIs in your target project:

```bash
gcloud services enable \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  iam.googleapis.com \
  cloudresourcemanager.googleapis.com \
  iamcredentials.googleapis.com \
  sts.googleapis.com \
  --project="${PROJECT_ID}"
```

Create an Artifact Registry Docker repository if you do not already have one:

```bash
gcloud artifacts repositories create "${REPOSITORY_NAME}" \
  --repository-format=docker \
  --location="${REGION}" \
  --project="${PROJECT_ID}"
```

Create a deploy service account:

```bash
gcloud iam service-accounts create "${SERVICE_ACCOUNT_NAME}" \
  --display-name="GitHub Cloud Run Deployer" \
  --project="${PROJECT_ID}"
```

Grant the deployer access to the image repository, Cloud Run, and the Cloud Run runtime service account. The command below uses the Compute Engine default service account. Confirm it exists in the target project. If you use a dedicated runtime identity, grant the role on that account and pass it with `--service-account` in the deploy step.

```bash
gcloud artifacts repositories add-iam-policy-binding "${REPOSITORY_NAME}" \
  --location="${REGION}" \
  --project="${PROJECT_ID}" \
  --member="serviceAccount:${SERVICE_ACCOUNT_NAME}@${PROJECT_ID}.iam.gserviceaccount.com" \
  --role="roles/artifactregistry.writer"

gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
  --member="serviceAccount:${SERVICE_ACCOUNT_NAME}@${PROJECT_ID}.iam.gserviceaccount.com" \
  --role="roles/run.admin"

gcloud iam service-accounts add-iam-policy-binding \
  "${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
  --project="${PROJECT_ID}" \
  --member="serviceAccount:${SERVICE_ACCOUNT_NAME}@${PROJECT_ID}.iam.gserviceaccount.com" \
  --role="roles/iam.serviceAccountUser"
```

Create a GitHub Actions Workload Identity pool and provider. The provider uses immutable repository and owner IDs and accepts tokens from the deployment workflow on `main`.

```bash
gcloud iam workload-identity-pools create "github" \
  --project="${PROJECT_ID}" \
  --location="global" \
  --display-name="GitHub Actions Pool"

export WORKLOAD_IDENTITY_POOL_ID="$(gcloud iam workload-identity-pools describe github \
  --project="${PROJECT_ID}" \
  --location="global" \
  --format="value(name)")"

export WORKLOAD_IDENTITY_PROVIDER_ID="github-actions"

gcloud iam workload-identity-pools providers create-oidc "${WORKLOAD_IDENTITY_PROVIDER_ID}" \
  --project="${PROJECT_ID}" \
  --location="global" \
  --workload-identity-pool="github" \
  --display-name="Join Quest GitHub Actions" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id" \
  --attribute-condition="assertion.repository_owner_id == '${GITHUB_OWNER_ID}' && assertion.repository_id == '${GITHUB_REPO_ID}' && assertion.workflow_ref == '${GITHUB_DEPLOY_WORKFLOW_REF}'" \
  --issuer-uri="https://token.actions.githubusercontent.com"

gcloud iam service-accounts add-iam-policy-binding \
  "${SERVICE_ACCOUNT_NAME}@${PROJECT_ID}.iam.gserviceaccount.com" \
  --project="${PROJECT_ID}" \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/${WORKLOAD_IDENTITY_POOL_ID}/attribute.repository_id/${GITHUB_REPO_ID}"

export WORKLOAD_IDENTITY_PROVIDER="$(gcloud iam workload-identity-pools providers describe "${WORKLOAD_IDENTITY_PROVIDER_ID}" \
  --project="${PROJECT_ID}" \
  --location="global" \
  --workload-identity-pool="github" \
  --format="value(name)")"
```

### GitHub repository settings

Set the required repository variable `GCP_PROJECT_ID` to the project ID. Set these optional variables only to override the defaults:

- `GCP_REGION` defaults to `us-central1`
- `GCP_ARTIFACT_REPOSITORY` defaults to `join-quest`
- `CLOUD_RUN_SERVICE` defaults to `join-quest`

Add these as either repository variables or repository secrets:

- `GCP_WORKLOAD_IDENTITY_PROVIDER` with the full `WORKLOAD_IDENTITY_PROVIDER` resource name from the setup step
- `GCP_SERVICE_ACCOUNT` with the value `${SERVICE_ACCOUNT_NAME}@${PROJECT_ID}.iam.gserviceaccount.com`

The workflow uses keyless auth through OIDC and does not need a JSON service-account key.

### GitHub Actions deploy flow

Pull requests run lint, unit tests, and a Chromium smoke test against the Linux AMD64 image. On pushes to `main` or manual runs from `main`, the deploy job pushes that verified image to Artifact Registry and deploys it to Cloud Run after the checks pass.

The service listens on port `8080` and allows public traffic. Before the first deploy, confirm the target project allows public ingress and permits disabling the Cloud Run Invoker IAM check.

### Rollback

If a release is bad, either:

- redeploy a prior revision from the Cloud Run console, or
- run `gcloud run services update-traffic` to point traffic at an earlier revision, or
- temporarily disable the GitHub Actions workflow until the next fix is ready

### Production note

Pyodide still loads from `cdn.jsdelivr.net` in the browser, so production uptime depends partly on that CDN in v1.

## Notes

- The Python runtime is fully client-side. There is no backend or user account system in v1.
- Mission grading uses hidden expected outputs plus rubric-style interpretation checks; it does not use an LLM.
- Vite currently warns that the Pyodide bundle is large. That is expected for this version because the app ships a browser Python runtime.
