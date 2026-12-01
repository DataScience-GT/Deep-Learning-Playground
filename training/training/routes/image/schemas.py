from typing import Literal, Optional
from ninja import Schema

# same layer format as tabular (one class, so DLModel accepts both)
from training.routes.tabular.schemas import LayerParams


class ImageParams(Schema):
    trainspace_id: str
    name: str
    problem_type: Literal["CLASSIFICATION"]
    default: Optional[str]
    criterion: str
    optimizer_name: str
    shuffle: bool
    epochs: int
    test_size: float
    batch_size: int
    user_arch: list[LayerParams]
