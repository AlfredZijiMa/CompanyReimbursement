import base64
import io
from threading import Lock

import mammoth
import nh3
import pypdfium2 as pdfium
from flask import current_app, make_response, render_template_string, request

from .domain import fail

# PDFium does not support simultaneous calls from different Waitress threads.
_pdf_lock = Lock()


def _pdf_page(raw, number):
    with _pdf_lock, pdfium.PdfDocument(raw) as document:
        count = len(document)
        if not 1 <= number <= count:
            raise IndexError("Page outside document")
        page = document[number - 1]
        try:
            width, height = page.get_size()
            bitmap = page.render(scale=min(2, 2000 / max(width, height)))
            try:
                output = io.BytesIO()
                bitmap.to_pil().save(output, format="PNG")
            finally:
                bitmap.close()
        finally:
            page.close()
    return base64.b64encode(output.getvalue()).decode("ascii"), count


def document_preview(filename, raw, *, pdf):
    zh = request.args.get("lang") == "zh"
    if pdf and request.args.get("simple") != "1":
        response = make_response(
            render_template_string(
                _VIEWER, filename=filename, zh=zh, download=request.path
            )
        )
        response.headers["Content-Security-Policy"] = (
            "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; "
            "connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' blob: data:; "
            "img-src 'self' data: blob:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'"
        )
        return response
    number = request.args.get("page", 1, type=int)
    body, image, count = "", "", 0
    try:
        if pdf:
            image, count = _pdf_page(raw, number)
        else:
            converted = mammoth.convert_to_html(
                io.BytesIO(raw), external_file_access=False
            )
            body = nh3.clean(
                converted.value,
                tags={
                    "p",
                    "h1",
                    "h2",
                    "h3",
                    "h4",
                    "h5",
                    "h6",
                    "strong",
                    "em",
                    "u",
                    "s",
                    "sup",
                    "sub",
                    "br",
                    "table",
                    "thead",
                    "tbody",
                    "tr",
                    "th",
                    "td",
                    "ul",
                    "ol",
                    "li",
                    "img",
                    "blockquote",
                    "pre",
                },
                attributes={
                    "img": {"src", "alt"},
                    "th": {"rowspan", "colspan"},
                    "td": {"rowspan", "colspan"},
                },
                url_schemes={"data"},
            )
    except IndexError:
        fail("Page unavailable.", 404)
    except Exception:
        current_app.logger.exception("Document preview conversion failed")
        fail(
            "Unable to preview this document. Download the original from the ticket.",
            422,
        )
    response = make_response(
        render_template_string(
            _PAGE,
            filename=filename,
            body=body,
            image=image,
            number=number,
            count=count,
            zh=zh,
            lang="zh" if zh else "en",
            download=request.path,
        )
    )
    response.headers["Content-Security-Policy"] = (
        "sandbox allow-downloads; default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
    )
    return response


_PAGE = """<!doctype html><html lang="{{ 'zh-Hant' if zh else 'en' }}"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>{{ filename }}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#faf7f2;color:#33252a;font:1rem/1.55 system-ui,sans-serif}
header,main{max-width:70rem;margin:auto;padding:1rem;background:white;overflow-wrap:anywhere}
header,nav{display:flex;align-items:center;gap:1rem;flex-wrap:wrap}header{border-bottom:1px solid #dfd5c9}
header strong{margin-right:auto}a{color:#901729}main{overflow:auto}img{max-width:100%;height:auto}
table{border-collapse:collapse}td,th{border:1px solid #dfd5c9;padding:.4em}.page{display:block;margin:auto}
</style><header><strong>{{ filename }}</strong>
{% if count %}<nav>{% if number>1 %}<a href="?view=1&amp;simple=1&amp;lang={{lang}}&amp;page={{number-1}}">{{ '上一頁' if zh else 'Previous' }}</a>{% endif %}
<span>{{number}} / {{count}}</span>{% if number<count %}<a href="?view=1&amp;simple=1&amp;lang={{lang}}&amp;page={{number+1}}">{{ '下一頁' if zh else 'Next' }}</a>{% endif %}</nav>{% endif %}
<a href="{{download}}" download>{{ '下載原檔' if zh else 'Download original' }}</a></header>
<main>{% if image %}<img class="page" alt="{{filename}} ({{number}} / {{count}})" src="data:image/png;base64,{{image}}">
{% else %}{{body|safe}}{% endif %}</main></html>"""

_VIEWER = """<!doctype html><html lang="{{ 'zh-Hant' if zh else 'en' }}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>{{ filename }}</title>
<link rel="stylesheet" href="/pdf-viewer.css"><script type="module" src="/pdf-viewer.js"></script></head><body>
<header><div class="file"><strong>{{ filename }}</strong>
<a href="?view=1&amp;simple=1&amp;lang={{ 'zh' if zh else 'en' }}">{{ '簡易預覽' if zh else 'Basic preview' }}</a>
<a href="{{download}}" download>{{ '下載原檔' if zh else 'Download original' }}</a></div>
<div class="tools"><label>{{ '搜尋' if zh else 'Find' }} <input id="query" type="search" disabled></label>
<button id="previous" disabled>{{ '上一個結果' if zh else 'Previous match' }}</button>
<button id="next" disabled>{{ '下一個結果' if zh else 'Next match' }}</button>
<output id="matches" aria-live="polite"></output>
<label>{{ '縮放' if zh else 'Zoom' }} <select id="zoom" disabled>
<option value="page-width">{{ '符合頁寬' if zh else 'Fit width' }}</option>
{% for n in (50,75,100,125,150,200,300,400) %}<option value="{{ n/100 }}">{{n}}%</option>{% endfor %}</select></label>
<span id="position"></span></div></header>
<main><div id="pages" tabindex="0" aria-label="{{ '文件頁面' if zh else 'Document pages' }}"><div class="pdfViewer"></div></div></main>
<p id="status" role="status">{{ '正在載入 PDF…' if zh else 'Loading PDF…' }}</p></body></html>"""
