from __future__ import annotations

from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict


class OrmModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class MessageResponse(BaseModel):
    message: str


class Timestamped(OrmModel):
    created_at: datetime

def public_metadata(value):
    """Legacy audit rows and run snapshots can contain profile configuration."""
    if isinstance(value, dict):
        return {k: public_metadata(v) for k, v in value.items() if k not in {"effective_api_key_value", "api_key_value"}}
    if isinstance(value, list):
        return [public_metadata(item) for item in value]
    return value


PublicMetadata = Annotated[dict, AfterValidator(public_metadata)]
