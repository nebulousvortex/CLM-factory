"""Projects and durable jobs; preserve source files outside the database."""

from alembic import op
import sqlalchemy as sa

revision = "0001"
down_revision = None


def upgrade():
    op.create_table(
        "projects",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("document", sa.JSON(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("deleted", sa.Boolean(), nullable=False),
    )
    op.create_table(
        "jobs",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("project_id", sa.String(32), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("result", sa.JSON()),
        sa.Column("error", sa.String()),
        sa.Column("created", sa.Float(), nullable=False),
        sa.Column("heartbeat", sa.Float()),
        sa.Column("owner", sa.String(32)),
    )
    op.create_index("ix_jobs_project_id", "jobs", ["project_id"])
    op.create_index(
        "one_active_job_per_project",
        "jobs",
        ["project_id"],
        unique=True,
        sqlite_where=sa.text("status IN ('queued','running')"),
        postgresql_where=sa.text("status IN ('queued','running')"),
    )


def downgrade():
    op.drop_table("jobs")
    op.drop_table("projects")
