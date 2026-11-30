from ninja import Schema


class NotFoundError(Schema):
    message: str


class BadRequestError(Schema):
    message: str
