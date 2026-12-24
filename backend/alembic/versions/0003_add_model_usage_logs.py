"""add_model_usage_logs

Revision ID: 0003_model_usage_logs
Revises: 0002_enterprise
Create Date: 2026-12-24 16:10:00.000000
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0003_model_usage_logs"
down_revision = "0002_enterprise"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("model_usage_logs"):
        op.create_table(
            "model_usage_logs",
            sa.Column("id", sa.String(length=64), nullable=False),
            sa.Column("user_id", sa.String(length=64), nullable=True),
            sa.Column("model_id", sa.String(length=128), nullable=False),
            sa.Column("base_model_id", sa.String(length=128), nullable=True),
            sa.Column("chat_id", sa.String(length=128), nullable=True),
            sa.Column("message_id", sa.String(length=64), nullable=True),
            sa.Column("source", sa.String(length=32), nullable=False, server_default="chat"),
            sa.Column("input_tokens", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("output_tokens", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("total_tokens", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("has_usage", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("created_at", sa.BigInteger(), nullable=False),
            sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index("ix_model_usage_logs_created_at", "model_usage_logs", ["created_at"])
        op.create_index(
            "ix_model_usage_logs_model_created", "model_usage_logs", ["model_id", "created_at"]
        )
        op.create_index(
            "ix_model_usage_logs_user_created", "model_usage_logs", ["user_id", "created_at"]
        )
        op.create_index(
            "ix_model_usage_logs_source_created", "model_usage_logs", ["source", "created_at"]
        )
        op.create_index("ix_model_usage_logs_message_id", "model_usage_logs", ["message_id"])

    # Idempotent backfill of existing saved assistant messages
    if bind.dialect.name == "postgresql":
        op.execute(
            sa.text(
                """
                INSERT INTO model_usage_logs (
                    id, user_id, model_id, base_model_id, chat_id, message_id,
                    source, input_tokens, output_tokens, total_tokens, has_usage, created_at
                )
                SELECT
                    'bf_' || cm.id,
                    c.user_id,
                    COALESCE(NULLIF(cm.model_id, ''), NULLIF(c.model_id, ''), 'unknown'),
                    m.base_model_id,
                    cm.chat_id,
                    cm.id,
                    'chat',
                    COALESCE((cm.usage->>'prompt_tokens')::bigint, (cm.usage->>'input_tokens')::bigint, 0),
                    COALESCE((cm.usage->>'completion_tokens')::bigint, (cm.usage->>'output_tokens')::bigint, 0),
                    COALESCE(
                        NULLIF((cm.usage->>'total_tokens')::bigint, 0),
                        COALESCE((cm.usage->>'prompt_tokens')::bigint, (cm.usage->>'input_tokens')::bigint, 0)
                        + COALESCE((cm.usage->>'completion_tokens')::bigint, (cm.usage->>'output_tokens')::bigint, 0)
                    ),
                    (
                        COALESCE((cm.usage->>'total_tokens')::bigint, 0) > 0
                        OR COALESCE((cm.usage->>'prompt_tokens')::bigint, 0) > 0
                        OR COALESCE((cm.usage->>'completion_tokens')::bigint, 0) > 0
                    ),
                    cm.created_at
                FROM chat_messages cm
                JOIN chats c ON c.id = cm.chat_id
                LEFT JOIN models m ON m.id = COALESCE(NULLIF(cm.model_id, ''), c.model_id)
                WHERE cm.role = 'assistant'
                  AND NOT EXISTS (
                      SELECT 1 FROM model_usage_logs l WHERE l.message_id = cm.id
                  )
                """
            )
        )


def downgrade() -> None:
    op.drop_index("ix_model_usage_logs_message_id", table_name="model_usage_logs")
    op.drop_index("ix_model_usage_logs_source_created", table_name="model_usage_logs")
    op.drop_index("ix_model_usage_logs_user_created", table_name="model_usage_logs")
    op.drop_index("ix_model_usage_logs_model_created", table_name="model_usage_logs")
    op.drop_index("ix_model_usage_logs_created_at", table_name="model_usage_logs")
    op.drop_table("model_usage_logs")
