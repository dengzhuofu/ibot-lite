"""File storage, knowledge base, directory tree, and pgvector document chunk ORM models."""

from __future__ import annotations

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    BigInteger,
    Boolean,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from sqlalchemy.types import JSON

from app.core.database import Base
from app.models.auth import JsonType
from app.models.base import epoch_now, new_id


class FileRecord(Base):
    """Unified uploaded file metadata and extracted text cache."""

    __tablename__ = "files"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(128), nullable=False, default="application/octet-stream")
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    storage_path: Mapped[str] = mapped_column(Text, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False, default="", index=True)
    extracted_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    meta: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class KnowledgeBase(Base):
    """Enterprise knowledge base supporting pgvector, Chroma, Milvus, Qdrant, and external APIs."""

    __tablename__ = "knowledge_bases"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    vector_db: Mapped[str] = mapped_column(String(32), nullable=False, default="pgvector")
    embedding_model: Mapped[str] = mapped_column(String(128), nullable=False, default="local-384")
    chunk_size: Mapped[int] = mapped_column(Integer, nullable=False, default=800)
    chunk_overlap: Mapped[int] = mapped_column(Integer, nullable=False, default=120)
    is_external: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    external_config: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    meta: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    access_grants: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class KnowledgeDirectory(Base):
    """Hierarchical directory tree inside a knowledge base."""

    __tablename__ = "knowledge_directories"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    knowledge_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("knowledge_bases.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    parent_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("knowledge_directories.id", ondelete="CASCADE"),
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class KnowledgeFile(Base):
    """Link table tracking document ingestion status inside a knowledge base."""

    __tablename__ = "knowledge_files"
    __table_args__ = (
        UniqueConstraint("knowledge_id", "file_id", name="uq_knowledge_file_pair"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    knowledge_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("knowledge_bases.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    directory_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("knowledge_directories.id", ondelete="SET NULL"),
        nullable=True,
    )
    file_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("files.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="indexed")
    chunk_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class DocumentChunk(Base):
    """Indexed document chunk with pgvector 384-d embedding for hybrid vector + BM25 search."""

    __tablename__ = "document_chunks"
    __table_args__ = (
        Index("ix_document_chunks_kb_file", "knowledge_id", "file_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    knowledge_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("knowledge_bases.id", ondelete="CASCADE"),
        nullable=False,
    )
    file_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("files.id", ondelete="CASCADE"),
        nullable=False,
    )
    chunk_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    vmetadata: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    embedding: Mapped[list[float] | None] = mapped_column(
        Vector(384).with_variant(JSON(), "sqlite"),
        nullable=True,
    )
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
