"""Does the default model's final Softmax hurt training? (#40)

Trains the default tabular model twice per seed, with and without the final
SOFTMAX layer, using the same pieces as tabularTrainTask in
training/core/celery/worker.py (dataset creator, DLModel, optimizer at lr 0.05,
CELOSS, ClassificationTrainer). Same seed = same split and same initial
weights for the shared layers, so the two runs are paired.

Run from training/:
    uv run python -m benchmarks.softmax_ce
Writes benchmarks/results/softmax_ce.json.

The gap shows once features are standardized (#30). On unscaled features the
SGD run is dominated by feature scale and the two variants are not
significantly different.
"""

import json
import random
import sys
from pathlib import Path

import numpy as np
import torch
from scipy import stats
from torch.utils.data import DataLoader

from training.core.celery.criterion import getCriterionHandler
from training.core.celery.dataset import SklearnDatasetCreator
from training.core.celery.dl_model import DLModel
from training.core.celery.optimizer import getOptimizer
from training.core.celery.trainer import ClassificationTrainer

# The LayerParams type DLModel.fromLayerParamsList is annotated with.
from training.core.celery.dl_model import LayerParams

SEEDS = range(10)
EPOCHS = 50
BATCH_SIZE = 20
TEST_SIZE = 0.2
LR = 0.05  # hardcoded in tabularTrainTask


# DEFAULT_LAYERS.IRIS from the frontend, before #40 (input size per dataset)
def default_arch(n_features: int, n_classes: int, softmax: bool) -> list[dict]:
    arch = [
        {"value": "LINEAR", "parameters": [n_features, 10]},
        {"value": "RELU", "parameters": []},
        {"value": "LINEAR", "parameters": [10, n_classes]},
    ]
    if softmax:
        arch.append({"value": "SOFTMAX", "parameters": [-1]})
    return arch


DATASETS = {"IRIS": (4, 3), "WINE": (13, 3)}


def train_once(dataset: str, optimizer: str, seed: int, softmax: bool) -> float:
    random.seed(seed)
    np.random.seed(seed)  # train_test_split draws from numpy's global RNG
    torch.manual_seed(seed)
    creator = SklearnDatasetCreator.fromDefault(dataset, TEST_SIZE, True)
    train_loader = DataLoader(
        creator.createTrainDataset(),
        batch_size=BATCH_SIZE,
        shuffle=False,
        drop_last=True,
    )
    test_loader = DataLoader(
        creator.createTestDataset(),
        batch_size=BATCH_SIZE,
        shuffle=False,
        drop_last=True,
    )
    n_features, n_classes = DATASETS[dataset]
    model = DLModel.fromLayerParamsList(
        [LayerParams(**layer) for layer in default_arch(n_features, n_classes, softmax)]
    )
    trainer = ClassificationTrainer(
        train_loader,
        test_loader,
        model,
        getOptimizer(model, optimizer, LR),
        getCriterionHandler("CELOSS"),
        EPOCHS,
        creator.getCategoryList(),
    )
    last = None
    for last in trainer:
        pass
    assert last is not None
    return float(last.test_accuracy)


def mean_ci(values: list[float]) -> dict:
    x = np.asarray(values, dtype=float)
    half = stats.t.ppf(0.975, len(x) - 1) * x.std(ddof=1) / np.sqrt(len(x))
    return {
        "mean": float(x.mean()),
        "ci95": [float(x.mean() - half), float(x.mean() + half)],
    }


def main() -> None:
    results = []
    for dataset in DATASETS:
        for optimizer in ["SGD", "ADAM"]:
            with_sm = [train_once(dataset, optimizer, s, True) for s in SEEDS]
            without = [train_once(dataset, optimizer, s, False) for s in SEEDS]
            diff = mean_ci([b - a for a, b in zip(with_sm, without)])
            row = {
                "dataset": dataset,
                "optimizer": optimizer,
                "test_acc_with_softmax": mean_ci(with_sm),
                "test_acc_without_softmax": mean_ci(without),
                "paired_gain": diff,
                "significant": bool(diff["ci95"][0] > 0 or diff["ci95"][1] < 0),
                "per_seed": {"with_softmax": with_sm, "without_softmax": without},
            }
            results.append(row)
            print(
                f"{dataset:5} {optimizer:4} with {row['test_acc_with_softmax']['mean']:.3f}"
                f"  without {row['test_acc_without_softmax']['mean']:.3f}"
                f"  gain {diff['mean']:+.3f} [{diff['ci95'][0]:+.3f}, {diff['ci95'][1]:+.3f}]",
                file=sys.stderr,
            )
    out = Path(__file__).parent / "results" / "softmax_ce.json"
    out.parent.mkdir(exist_ok=True)
    config = {
        "seeds": list(SEEDS),
        "epochs": EPOCHS,
        "batch_size": BATCH_SIZE,
        "test_size": TEST_SIZE,
        "lr": LR,
        "torch": torch.__version__,
    }
    out.write_text(json.dumps({"config": config, "results": results}, indent=2) + "\n")


if __name__ == "__main__":
    main()
