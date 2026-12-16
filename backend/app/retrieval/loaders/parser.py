"""Real enterprise document loaders (PyMuPDF/pypdf, Word, Excel, PPT, Tika/Docling/External HTTP)
and text splitters (recursive character, tiktoken token splitter, and Markdown header splitter).
"""

from __future__ import annotations

import io
import logging
import re
from pathlib import Path
from typing import Any

import httpx

log = logging.getLogger(__name__)

_MD_HEADER_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*$")


def extract_text_from_bytes(filename: str, raw: bytes) -> str:
    """Extract plain text from enterprise document formats using local parsers."""
    ext = Path(filename).suffix.lower()

    if ext in {
        ".txt",
        ".md",
        ".markdown",
        ".csv",
        ".json",
        ".yaml",
        ".yml",
        ".xml",
        ".html",
        ".htm",
        ".log",
        ".py",
        ".ts",
        ".tsx",
        ".js",
        ".jsx",
        ".sql",
    }:
        for enc in ("utf-8-sig", "utf-8", "gb18030", "latin-1"):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        return raw.decode("utf-8", errors="replace")

    if ext == ".pdf":
        # Prefer PyMuPDF (fitz) for accurate Chinese/layout extraction; fallback to pypdf
        try:
            import pymupdf  # type: ignore

            pages: list[str] = []
            with pymupdf.open(stream=raw, filetype="pdf") as doc:
                for idx, page in enumerate(doc, start=1):
                    txt = (page.get_text("text") or "").strip()
                    if txt:
                        pages.append(f"--- Page {idx} ---\n{txt}")
            if pages:
                return "\n\n".join(pages)
        except Exception as exc:
            log.debug("PyMuPDF extraction failed for %s, falling back to pypdf: %s", filename, exc)

        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(raw))
        pages = []
        for idx, page in enumerate(reader.pages, start=1):
            txt = (page.extract_text() or "").strip()
            if txt:
                pages.append(f"--- Page {idx} ---\n{txt}")
        return "\n\n".join(pages)

    if ext == ".docx":
        import docx

        doc = docx.Document(io.BytesIO(raw))
        blocks: list[str] = []
        for para in doc.paragraphs:
            if para.text.strip():
                blocks.append(para.text.strip())
        for table in doc.tables:
            for row in table.rows:
                cells = [c.text.strip().replace("\n", " ") for c in row.cells]
                if any(cells):
                    blocks.append(" | ".join(cells))
        return "\n".join(blocks)

    if ext in {".xlsx", ".xlsm"}:
        import openpyxl

        wb = openpyxl.load_workbook(io.BytesIO(raw), data_only=True, read_only=True)
        sheets: list[str] = []
        for sheet_name in wb.sheetnames:
            ws = wb[sheet_name]
            lines = [f"## Sheet: {sheet_name}"]
            for row in ws.iter_rows(values_only=True):
                vals = [str(v).strip() for v in row if v is not None and str(v).strip()]
                if vals:
                    lines.append(" | ".join(vals))
            if len(lines) > 1:
                sheets.append("\n".join(lines))
        wb.close()
        return "\n\n".join(sheets)

    if ext == ".pptx":
        from pptx import Presentation

        prs = Presentation(io.BytesIO(raw))
        slides: list[str] = []
        for idx, slide in enumerate(prs.slides, start=1):
            lines = [f"--- Slide {idx} ---"]
            for shape in slide.shapes:
                if hasattr(shape, "text") and shape.text and shape.text.strip():
                    lines.append(shape.text.strip())
            if len(lines) > 1:
                slides.append("\n".join(lines))
        return "\n\n".join(slides)

    return raw.decode("utf-8", errors="ignore")


async def extract_text_async(
    filename: str,
    raw: bytes,
    rag_cfg: dict[str, Any] | None = None,
    content_type: str = "application/octet-stream",
) -> str:
    """Extract text honoring configured engine (default | tika | docling | external)."""
    cfg = rag_cfg or {}
    engine = str(cfg.get("content_extraction_engine") or "default").strip().lower()

    if engine == "tika":
        tika_url = str(cfg.get("tika_server_url") or "").strip().rstrip("/")
        if tika_url:
            try:
                async with httpx.AsyncClient(timeout=60.0) as client:
                    resp = await client.put(
                        f"{tika_url}/tika",
                        content=raw,
                        headers={"Accept": "text/plain", "Content-Type": content_type},
                    )
                    resp.raise_for_status()
                    text = resp.text.strip()
                    if text:
                        return text
            except Exception as exc:
                log.warning("Apache Tika extraction failed (%s), falling back to built-in: %s", tika_url, exc)

    elif engine == "docling":
        docling_url = str(cfg.get("docling_server_url") or "").strip().rstrip("/")
        if docling_url:
            try:
                endpoint = docling_url if "/v1/" in docling_url else f"{docling_url}/v1/convert/file"
                async with httpx.AsyncClient(timeout=90.0) as client:
                    resp = await client.post(
                        endpoint,
                        files={"files": (filename, raw, content_type)},
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    doc_obj = data.get("document") if isinstance(data, dict) else None
                    if isinstance(doc_obj, dict):
                        md = doc_obj.get("md_content") or doc_obj.get("text_content") or ""
                        if md.strip():
                            return md.strip()
                    if isinstance(data, dict) and data.get("content"):
                        return str(data["content"]).strip()
            except Exception as exc:
                log.warning("Docling extraction failed (%s), falling back to built-in: %s", docling_url, exc)

    elif engine == "external":
        ext_url = str(cfg.get("external_extractor_url") or "").strip()
        if ext_url:
            try:
                headers: dict[str, str] = {}
                api_key = str(cfg.get("external_extractor_api_key") or "").strip()
                if api_key:
                    headers["Authorization"] = f"Bearer {api_key}"
                async with httpx.AsyncClient(timeout=90.0) as client:
                    resp = await client.post(
                        ext_url,
                        headers=headers,
                        files={"file": (filename, raw, content_type)},
                    )
                    resp.raise_for_status()
                    ctype = resp.headers.get("content-type", "")
                    if "json" in ctype:
                        data = resp.json()
                        txt = data.get("content") or data.get("text") or data.get("page_content") or ""
                        if str(txt).strip():
                            return str(txt).strip()
                    elif resp.text.strip():
                        return resp.text.strip()
            except Exception as exc:
                log.warning("External extractor failed (%s), falling back to built-in: %s", ext_url, exc)

    return extract_text_from_bytes(filename, raw)


def _split_recursive(cleaned: str, chunk_size: int, chunk_overlap: int) -> list[str]:
    chunk_size = max(120, chunk_size)
    chunk_overlap = max(0, min(chunk_overlap, chunk_size // 2))
    chunks: list[str] = []
    start = 0
    length = len(cleaned)
    while start < length:
        end = min(start + chunk_size, length)
        if end < length:
            sep_idx = max(
                cleaned.rfind("\n\n", start + chunk_size // 2, end),
                cleaned.rfind("\n", start + chunk_size // 2, end),
                cleaned.rfind("。", start + chunk_size // 2, end),
                cleaned.rfind(". ", start + chunk_size // 2, end),
            )
            if sep_idx > start:
                end = sep_idx + 1
        piece = cleaned[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= length:
            break
        start = max(end - chunk_overlap, start + 1)
    return chunks


def _split_by_tokens(cleaned: str, chunk_size: int, chunk_overlap: int) -> list[str]:
    """Real tiktoken cl100k_base token-based chunking."""
    try:
        import tiktoken

        enc = tiktoken.get_encoding("cl100k_base")
        tokens = enc.encode(cleaned)
        if not tokens:
            return []
        size = max(64, chunk_size)
        overlap = max(0, min(chunk_overlap, size // 2))
        step = max(1, size - overlap)
        out: list[str] = []
        for i in range(0, len(tokens), step):
            piece = enc.decode(tokens[i : i + size]).strip()
            if piece:
                out.append(piece)
            if i + size >= len(tokens):
                break
        return out
    except Exception as exc:
        log.warning("tiktoken splitter unavailable, falling back to recursive: %s", exc)
        return _split_recursive(cleaned, chunk_size, chunk_overlap)


def _split_markdown_sections(cleaned: str) -> list[str]:
    """Split text on Markdown headings while preserving active heading breadcrumb."""
    sections: list[str] = []
    heading_stack: list[tuple[int, str]] = []
    buf: list[str] = []

    def flush() -> None:
        body = "\n".join(buf).strip()
        if not body:
            return
        prefix = " > ".join(h for _, h in heading_stack)
        if prefix and not body.startswith("#"):
            sections.append(f"[{prefix}]\n{body}")
        else:
            sections.append(body)

    for line in cleaned.splitlines():
        m = _MD_HEADER_RE.match(line)
        if m:
            flush()
            buf = [line]
            level = len(m.group(1))
            title = m.group(2).strip()
            while heading_stack and heading_stack[-1][0] >= level:
                heading_stack.pop()
            heading_stack.append((level, title))
        else:
            buf.append(line)
    flush()
    return sections or [cleaned]


def split_text_chunks(
    text: str,
    chunk_size: int = 800,
    chunk_overlap: int = 120,
    *,
    splitter: str = "recursive",
    markdown_header_splitter: bool = False,
) -> list[str]:
    """Split extracted document text using recursive, token (tiktoken), and optional Markdown header rules."""
    cleaned = "\n".join(line.rstrip() for line in text.replace("\r\n", "\n").splitlines()).strip()
    if not cleaned:
        return []

    sub_split = _split_by_tokens if splitter == "token" else _split_recursive

    if markdown_header_splitter:
        out: list[str] = []
        for sec in _split_markdown_sections(cleaned):
            if len(sec) <= chunk_size and splitter != "token":
                out.append(sec)
            else:
                out.extend(sub_split(sec, chunk_size, chunk_overlap))
        return out

    return sub_split(cleaned, chunk_size, chunk_overlap)
