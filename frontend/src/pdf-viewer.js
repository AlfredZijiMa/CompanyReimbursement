import {
  AnnotationEditorType,
  AnnotationMode,
  GlobalWorkerOptions,
  getDocument,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  EventBus,
  FindState,
  PDFFindController,
  PDFLinkService,
  PDFViewer,
} from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/legacy/web/pdf_viewer.css";
import "./pdf-toolbar.css";

GlobalWorkerOptions.workerSrc = workerUrl;
const byId = (id) => document.getElementById(id);
const zh = document.documentElement.lang === "zh-Hant";
const query = byId("query");
const zoom = byId("zoom");
const status = byId("status");
const events = new EventBus();
const links = new PDFLinkService({ eventBus: events });
links.externalLinkEnabled = false;
const find = new PDFFindController({ eventBus: events, linkService: links });

async function openDocument() {
  const viewer = new PDFViewer({
    container: byId("pages"),
    eventBus: events,
    linkService: links,
    findController: find,
    annotationMode: AnnotationMode.ENABLE,
    annotationEditorMode: AnnotationEditorType.DISABLE,
  });
  links.setViewer(viewer);
  const doc = await getDocument({
    url: location.pathname,
    disableRange: true,
    enableXfa: false,
    cMapUrl: "/pdf-resources/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdf-resources/standard_fonts/",
    wasmUrl: "/pdf-resources/wasm/",
    iccUrl: "/pdf-resources/iccs/",
  }).promise;

  function position(page) {
    byId("position").textContent = page + " / " + doc.numPages;
  }
  events.on("pagechanging", (event) => position(event.pageNumber));
  // Keep visible annotation appearances (e.g. stamps) read-only.
  events.on("annotationlayerrendered", ({ source }) => {
    const layer = source.div.querySelector(".annotationLayer");
    if (layer) layer.inert = true;
  });
  events.on("pagesinit", () => {
    viewer.currentScaleValue = "page-width";
    const page = Number(new URLSearchParams(location.search).get("page"));
    if (Number.isInteger(page) && page >= 1 && page <= doc.numPages)
      viewer.currentPageNumber = page;
    position(viewer.currentPageNumber);
    query.disabled = zoom.disabled = false;
    status.hidden = true;
  });
  events.on("pagerendered", ({ error }) => {
    if (error) showError();
  });
  zoom.onchange = () => {
    viewer.currentScaleValue = zoom.value;
  };
  viewer.setDocument(doc);
  links.setDocument(doc);
}

function search(again, backwards = false) {
  byId("previous").disabled = byId("next").disabled = !query.value;
  if (!query.value) byId("matches").textContent = "";
  events.dispatch("find", {
    source: query,
    type: again ? "again" : "",
    query: query.value,
    highlightAll: true,
    caseSensitive: false,
    entireWord: false,
    findPrevious: backwards,
  });
}
function showCount({ matchesCount, state }) {
  if (!query.value) return;
  if (matchesCount.total)
    byId("matches").textContent =
      matchesCount.current + " / " + matchesCount.total;
  else
    byId("matches").textContent =
      state === FindState.NOT_FOUND
        ? zh
          ? "找不到相符文字"
          : "No matches"
        : "";
}
events.on("updatefindmatchescount", showCount);
events.on("updatefindcontrolstate", showCount);
query.oninput = () => search(false);
query.onkeydown = (event) => {
  if (event.key === "Enter") search(true, event.shiftKey);
};
byId("previous").onclick = () => search(true, true);
byId("next").onclick = () => search(true);
document.addEventListener("keydown", (event) => {
  if (
    (event.ctrlKey || event.metaKey) &&
    event.key.toLowerCase() === "f" &&
    !query.disabled
  ) {
    event.preventDefault();
    query.focus();
    query.select();
  }
});
function showError() {
  status.hidden = false;
  status.textContent = zh
    ? "無法顯示 PDF。請使用簡易預覽或下載原檔。"
    : "Unable to display the PDF. Use Basic preview or Download original.";
}
openDocument().catch(showError);
