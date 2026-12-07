# Deep Learning Playground

Deep Learning Playground (DLP) is a Data Science at Georgia Tech (DS@GT) club project: a web app where you upload a dataset, set hyperparameters, and assemble a PyTorch model with a drag-and-drop layer UI, with no training code to write. It is for people learning deep learning who want to see layers, loss functions and optimizers at work, and for club members who want to build on the stack.

This is the club repo, [DataScience-GT/Deep-Learning-Playground](https://github.com/DataScience-GT/Deep-Learning-Playground), forked from [DSGT-DLP/Deep-Learning-Playground](https://github.com/DSGT-DLP/Deep-Learning-Playground). The default branch is `nextjs`. Clone, branch and open pull requests here.

Status: not deployed. Only the built-in dataset training path has been checked, and only locally. Training needs AWS (Firebase auth, S3), which the club is still setting up.

## Architecture

```mermaid
flowchart LR
    Browser --> FE["frontend/ - Next.js :3000"]
    FE -- "/api/training/*" --> DJ["training/ - Django :8000"]
    DJ --> CW["Celery worker"]
    CW --> R[("Redis")]
    DJ -. "Firebase auth, S3" .-> AWS[("AWS")]
    FE -- "/api/lambda/*" --> SLS["serverless/ - SST Lambda"]
```

The frontend proxies `/api/training/*` to Django on `127.0.0.1:8000` (see `frontend/next.config.js`). `backend/` (Flask) is legacy and not part of the setup. Directory-level details live in [`.github/Architecture.md`](.github/Architecture.md).

## Setup

### 1. Install the tools

- git
- Node.js 22 and pnpm: run `corepack enable` once, and pnpm is pinned by `frontend/package.json`. Do not use npm or yarn in `frontend/`.
- Docker, see below.
- tmux (only for the one-script boot).

### 2. Install Docker

The training service runs through `training/docker-compose.yml`, so you need a Docker runtime.

Option A, any OS: install [Docker Desktop](https://www.docker.com/products/docker-desktop/).

Option B, macOS or Linux: use [colima](https://github.com/abiosoft/colima), a container runtime that runs in the background.

1. Install it with one of these:

   ```sh
   # Homebrew
   brew install colima

   # MacPorts
   sudo port install colima

   # Nix
   nix-env -iA nixpkgs.colima

   # Mise
   mise use -g colima@latest
   ```

2. Start it:

   ```sh
   colima start
   ```

   To set CPU and memory, add flags: `colima start --cpu 4 --memory 6`.

### 3. Clone

```sh
git clone --single-branch --branch nextjs https://github.com/DataScience-GT/Deep-Learning-Playground.git
cd Deep-Learning-Playground
```

### 4. Boot the dev setup

One script: `tmux-script.sh` opens a tmux session `dl-playground` with a `backend` window (`dlp-cli backend start`) and a `frontend` window (`dlp-cli frontend start`). It needs [dlp-cli](https://github.com/DSGT-DLP/dlp-cli#readme) installed.

```sh
./tmux-script.sh
```

Or run the two services yourself, in two terminals.

Frontend (http://localhost:3000):

```sh
cd frontend
cp .env.example .env    # fill in the values you have, never commit .env
pnpm install
pnpm start
```

Training service (Django, Celery and Redis on http://localhost:8000):

```sh
mkdir -p ~/.aws         # the compose file bind-mounts this folder
cd training
docker compose up --build
```

With AWS SSO set up for the club account, run `AWS_PROFILE=dlp docker compose up --build` instead (`aws sso login --profile=dlp` first).

Check it is up:

```sh
curl http://localhost:8000/api/test
```

### Tests

```sh
(cd frontend && pnpm lint && pnpm test)
(cd training && AWS_ACCESS_KEY_ID=testing AWS_SECRET_ACCESS_KEY=testing AWS_DEFAULT_REGION=us-west-2 uv run pytest tests)
```

Running Django without Docker (uv): see [`training/README.md`](training/README.md).

## Contributing

Branch from `nextjs` (`./create-branch.sh <name>` does it), open an issue first for non-trivial work, and send a pull request into `nextjs`. See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](.github/CODE_OF_CONDUCT.md). Do not commit secrets.

## License

Application code is MIT, see [LICENSE](LICENSE). Documentation is Creative Commons, see [`.github/LICENSE-docs`](.github/LICENSE-docs).
