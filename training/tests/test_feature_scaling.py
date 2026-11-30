import numpy as np
import pytest

from training.core.celery.dataset import SklearnDatasetCreator


@pytest.mark.parametrize("dataset", ["IRIS", "WINE", "DIABETES"])
def test_features_are_standardized_on_train_split(dataset):
    creator = SklearnDatasetCreator.fromDefault(dataset, test_size=0.2, shuffle=True)
    X_train = creator._X_train.to_numpy()

    np.testing.assert_allclose(X_train.mean(axis=0), 0, atol=1e-6)
    np.testing.assert_allclose(X_train.std(axis=0), 1, atol=1e-6)
    # the test split reuses the training scaler, so it is close to but not
    # exactly mean 0 / std 1; it just must not be on the raw scale anymore
    assert np.abs(creator._X_test.to_numpy()).max() < 20
