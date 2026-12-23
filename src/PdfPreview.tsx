import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { keys } from "./platform";
import {
  getDocument,
  GlobalWorkerOptions,
  TextLayer,
  type PDFDocumentProxy,
  type RenderTask,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Minus,
  Plus,
  Scan,
  Download,
} from "lucide-react";
import {
  findInPdf,
  lineAt,
  lineNear,
  pdfWords,
  type PdfWord,
  type Rect,
} from "./jump";
import type { SyncPoint, SyncTarget } from "./types";
GlobalWorkerOptions.workerSrc = workerUrl;

interface Props {
  data: Uint8Array | null;
  stale: boolean;
  /** A place to show and light up, once. */
  sync?: SyncTarget | null;
  onSynced?: () => void;
  /** Left out for a PDF that has no source to jump to. */
  onInverse?: (point: SyncPoint) => void;
  ref?: Ref<PdfHandle>;
  onExport?: () => void;
  /** Shown between the toolbar and the pages, such as a note about how the PDF was built. */
  notice?: ReactNode;
}
export interface PdfHandle {
  /** Asks for the source of the place last clicked, or else of what is being read. */
  jumpToSource: () => void;
}
/** Part of a page that lights up for a moment. */
interface Light {
  id: number;
  page: number;
  line: Rect;
  word: Rect[];
}
interface Size {
  width: number;
  height: number;
}
/** A place in the document that survives zooming, resizing and rebuilding. */
interface Anchor {
  page: number;
  fraction: number;
}

const texts = new WeakMap<PDFDocumentProxy, Map<number, Promise<PdfWord[]>>>();
const pen = document.createElement("canvas").getContext("2d")!;
/** The words of a page and where they are, read once for each document. */
function wordsOf(pdf: PDFDocumentProxy, number: number): Promise<PdfWord[]> {
  const known = texts.get(pdf) ?? new Map<number, Promise<PdfWord[]>>();
  texts.set(pdf, known);
  const read = async () => {
    const page = await pdf.getPage(number);
    const { items, styles } = await page.getTextContent();
    return pdfWords(
      items.filter((item) => "str" in item),
      number,
      page.getViewport({ scale: 1 }).transform,
      (text, font) => {
        pen.font = `100px ${styles[font]?.fontFamily ?? "serif"}`;
        return pen.measureText(text).width;
      },
    );
  };
  // A page that can't be read has no words; the jump then goes by SyncTeX alone.
  const words = known.get(number) ?? read().catch(() => []);
  known.set(number, words);
  return words;
}

export function PdfPreview({
  data,
  stale,
  sync,
  onSynced,
  onInverse,
  ref,
  onExport,
  notice,
}: Props) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<Size[]>([]);
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState(1);
  const [fit, setFit] = useState(true);
  const [width, setWidth] = useState(500);
  const [nearby, setNearby] = useState<Set<number>>(() => new Set([1]));
  const [error, setError] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const pages = useRef<(HTMLDivElement | null)[]>([]);
  const anchor = useRef<Anchor | null>(null);
  const loaded = useRef<PDFDocumentProxy | null>(null);
  const frame = useRef(0);
  const widest = Math.max(1, ...sizes.map((s) => s.width));
  const factor = fit ? Math.max(0.25, width / widest) : scale;
  const zoomed = useRef(factor);
  zoomed.current = factor;
  const [light, setLight] = useState<Light | null>(null);
  const lights = useRef(0);
  // Where a jump to the source starts: the place last clicked or jumped to.
  const spot = useRef<SyncPoint | null>(null);

  function lightUp(page: number, line: Rect, word: Rect[] = []) {
    setLight({ id: ++lights.current, page, line, word });
  }
  useEffect(() => {
    if (!light) return;
    // As long as the animation in styles.css.
    const timer = setTimeout(() => setLight(null), 1800);
    return () => clearTimeout(timer);
  }, [light]);
  // Places in the previous document say nothing about this one.
  useEffect(() => {
    spot.current = null;
    setLight(null);
  }, [pdf]);
  /** Scrolls to a part of a page, unless it is in view already. */
  function reveal(number: number, part: Rect) {
    const node = pages.current[number - 1];
    const view = scroller.current;
    if (!node || !view) return;
    const top = node.offsetTop + part.y * zoomed.current;
    const height = part.height * zoomed.current;
    const margin = Math.min(90, view.clientHeight / 4);
    if (
      top < view.scrollTop + margin ||
      top + height > view.scrollTop + view.clientHeight - margin
    )
      view.scrollTop = top - Math.max(margin, (view.clientHeight - height) / 2);
    const left = node.offsetLeft + part.x * zoomed.current;
    if (left < view.scrollLeft || left > view.scrollLeft + view.clientWidth - 40)
      view.scrollLeft = left - view.clientWidth / 3;
    setPage(number);
  }
  async function press(point: SyncPoint) {
    spot.current = point;
    if (!pdf) return;
    const words = await wordsOf(pdf, point.page);
    if (loaded.current !== pdf) return;
    const around = { x: point.x - 30, y: point.y - 9, width: 60, height: 18 };
    lightUp(point.page, lineAt(words, point.page, point.x, point.y) ?? around);
  }
  async function jumpToSource() {
    const view = scroller.current;
    if (!pdf || !view) return;
    const last = spot.current;
    const lastNode = last && pages.current[last.page - 1];
    if (last && lastNode) {
      const top = lastNode.offsetTop + last.y * zoomed.current - view.scrollTop;
      if (top > 0 && top < view.clientHeight) {
        void press(last);
        return onInverse?.(last);
      }
    }
    // What is being read: a little below the top of the view.
    const reading = view.scrollTop + Math.min(160, view.clientHeight / 3);
    const index = pages.current.findIndex(
      (node) => node && node.offsetTop + node.offsetHeight > reading,
    );
    const node = pages.current[index];
    if (!node) return;
    const y = Math.max(0, (reading - node.offsetTop) / zoomed.current);
    const line = lineNear(await wordsOf(pdf, index + 1), y, sizes[index].height);
    if (loaded.current !== pdf) return;
    const point = line
      ? { x: line.x + Math.min(20, line.width / 2), y: line.y + line.height / 2 }
      : { x: sizes[index].width / 2, y };
    if (line) lightUp(index + 1, line);
    onInverse?.({ page: index + 1, ...point });
  }
  useImperativeHandle(ref, () => ({ jumpToSource: () => void jumpToSource() }));

  function currentAnchor(): Anchor | null {
    const top = scroller.current?.scrollTop ?? 0;
    const index = pages.current.findIndex(
      (node) => node && node.offsetTop + node.offsetHeight > top,
    );
    const node = pages.current[index];
    return node
      ? {
          page: index + 1,
          fraction: Math.max(0, (top - node.offsetTop) / node.offsetHeight),
        }
      : null;
  }
  function goTo(target: number) {
    const node = pages.current[target - 1];
    if (node && scroller.current) scroller.current.scrollTop = node.offsetTop - 16;
    setPage(target);
  }
  function zoom(next: number | "fit") {
    anchor.current = currentAnchor();
    if (next === "fit") setFit(true);
    else {
      setFit(false);
      setScale(Math.max(0.4, Math.min(3, next)));
    }
  }

  useEffect(() => {
    if (!data) {
      setPdf(null);
      setSizes([]);
      return;
    }
    let disposed = false;
    let done = false;
    setError("");
    // Keep the reader's place when a rebuild replaces the document.
    anchor.current = currentAnchor();
    const task = getDocument({
      data: data.slice(),
      // Use only the renderer and text layer; never instantiate PDF scripting.
      enableXfa: false,
      useSystemFonts: true,
      cMapUrl: new URL("/pdf-assets/cmaps/", window.location.href).href,
      cMapPacked: true,
      standardFontDataUrl: new URL("/pdf-assets/standard_fonts/", window.location.href).href,
      wasmUrl: new URL("/pdf-assets/wasm/", window.location.href).href,
      iccUrl: new URL("/pdf-assets/iccs/", window.location.href).href,
    });
    task.promise
      .then(async (doc) => {
        const measured = await Promise.all(
          Array.from({ length: doc.numPages }, async (_, i) => {
            const view = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
            return { width: view.width, height: view.height };
          }),
        );
        done = true;
        if (disposed) {
          void doc.loadingTask.destroy();
          return;
        }
        const previous = loaded.current;
        loaded.current = doc;
        setSizes(measured);
        setPdf(doc);
        setPage((p) => Math.min(p, doc.numPages));
        // The previous document stays on screen until the new one has replaced it.
        if (previous) setTimeout(() => void previous.loadingTask.destroy(), 1000);
      })
      .catch((e) => {
        if (!disposed) setError(String(e));
      });
    return () => {
      disposed = true;
      if (!done) void task.destroy();
    };
  }, [data]);
  useEffect(() => () => void loaded.current?.loadingTask.destroy(), []);
  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => {
      const available = entries[0].contentRect.width;
      if (available > 64) {
        anchor.current ??= currentAnchor();
        setWidth(available - 48);
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // Only pages within about a screen of the view are drawn; others free their canvas.
  useEffect(() => {
    const root = scroller.current;
    if (!root || !pdf) return;
    const observer = new IntersectionObserver(
      (entries) =>
        setNearby((previous) => {
          const next = new Set(previous);
          for (const entry of entries) {
            const number = Number((entry.target as HTMLElement).dataset.page);
            if (entry.isIntersecting) next.add(number);
            else next.delete(number);
          }
          return next;
        }),
      { root, rootMargin: "150% 0px" },
    );
    pages.current.forEach((node) => node && observer.observe(node));
    return () => observer.disconnect();
  }, [pdf, sizes.length]);
  useLayoutEffect(() => {
    const target = anchor.current;
    anchor.current = null;
    const node = target && pages.current[target.page - 1];
    if (node && scroller.current)
      scroller.current.scrollTop = node.offsetTop + target.fraction * node.offsetHeight;
  }, [sizes, factor]);
  useEffect(() => {
    if (!sync || !pdf) return;
    let current = true;
    const numbers = [...new Set(sync.boxes.map((box) => box.page))]
      .filter((number) => number <= pdf.numPages)
      .sort((a, b) => a - b);
    void Promise.all(numbers.map((number) => wordsOf(pdf, number))).then((words) => {
      if (!current) return;
      const [box] = sync.boxes;
      const { page, line, word } = findInPdf(words.flat(), sync) ?? {
        page: box.page,
        line: box,
        word: [],
      };
      const part = word[0] ?? line;
      reveal(page, part);
      lightUp(page, line, word);
      spot.current = {
        page,
        x: part.x + part.width / 2,
        y: part.y + part.height / 2,
      };
      // Shown once: compiling again later must not scroll back here.
      onSynced?.();
    });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sync, pdf]);

  const onScroll = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const view = scroller.current;
      if (!view) return;
      const probe = view.scrollTop + view.clientHeight * 0.3;
      let current = 1;
      pages.current.forEach((node, i) => {
        if (node && node.offsetTop <= probe) current = i + 1;
      });
      setPage(current);
    });
  };
  const count = pdf ? sizes.length : 0;
  // A rebuilt PDF can be shorter; forget the pages it no longer has.
  pages.current.length = sizes.length;
  const step = (delta: number) => Math.round((factor + delta) * 10) / 10;
  return (
    <section className="pdf-pane" aria-label="PDF preview">
      <div className="pane-toolbar pdf-controls">
        <div className="toolbar-group">
          <button
            aria-label="Previous page"
            className="icon-button"
            disabled={!pdf || page <= 1}
            onClick={() => goTo(page - 1)}
          >
            <ChevronLeft size={18} />
          </button>
          <span className="page-count">
            {pdf ? `${page} / ${count}` : "No PDF yet"}
          </span>
          <button
            aria-label="Next page"
            className="icon-button"
            disabled={!pdf || page >= count}
            onClick={() => goTo(page + 1)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="toolbar-group">
          {stale && data && <span className="stale-pill">Previous build</span>}
          <button
            aria-label="Zoom out"
            className="icon-button"
            disabled={!pdf}
            onClick={() => zoom(step(-0.1))}
          >
            <Minus size={17} />
          </button>
          <span className="zoom-label">
            {fit ? "Fit width" : `${Math.round(scale * 100)}%`}
          </span>
          <button
            aria-label="Zoom in"
            className="icon-button"
            disabled={!pdf}
            onClick={() => zoom(step(0.1))}
          >
            <Plus size={17} />
          </button>
          <button
            aria-label="Fit PDF to width"
            className={`icon-button ${fit ? "selected" : ""}`}
            disabled={!pdf}
            onClick={() => zoom("fit")}
          >
            <Scan size={17} />
          </button>
          {onExport && (
            <>
              <span className="toolbar-divider" />
              <button
                className="icon-button"
                title="Export PDF"
                aria-label="Export PDF"
                disabled={!data}
                onClick={onExport}
              >
                <Download size={17} />
              </button>
            </>
          )}
        </div>
      </div>
      {notice}
      <div className="pdf-scroll" ref={scroller} onScroll={onScroll}>
        {error ? (
          <div className="empty-state">
            <FileText size={28} />
            <h3>Couldn’t display this PDF</h3>
            <p>{error}</p>
          </div>
        ) : pdf ? (
          sizes.map((size, i) => (
            <PdfPage
              key={i}
              pageRef={(node) => {
                pages.current[i] = node;
              }}
              pdf={pdf}
              number={i + 1}
              width={size.width * factor}
              height={size.height * factor}
              factor={factor}
              active={nearby.has(i + 1)}
              light={light?.page === i + 1 ? light : null}
              onPress={onInverse && ((point) => void press(point))}
              onInverse={onInverse}
            />
          ))
        ) : (
          <div className="preview-placeholder">
            <div className="paper-ghost">
              <div className="ghost-title" />
              <div className="ghost-subtitle" />
              <div className="ghost-rule" />
              {Array.from({ length: 9 }, (_, i) => (
                <div key={i} className={`ghost-line line-${i % 3}`} />
              ))}
              <div className="ghost-equation">E = mc²</div>
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className={`ghost-line line-${i % 3}`} />
              ))}
            </div>
            <div className="preview-invitation">
              <h3>Your ideas, on paper.</h3>
              <p>Compile your project to see the PDF here.</p>
              <span className="shortcut">
                <kbd>{keys("Ctrl Enter")}</kbd>
              </span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function PdfPage({
  pageRef,
  pdf,
  number,
  width,
  height,
  factor,
  active,
  light,
  onPress,
  onInverse,
}: {
  pageRef: (node: HTMLDivElement | null) => void;
  pdf: PDFDocumentProxy;
  number: number;
  width: number;
  height: number;
  factor: number;
  active: boolean;
  light: Light | null;
  onPress?: (point: SyncPoint) => void;
  onInverse?: (point: SyncPoint) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    text = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let render: RenderTask | undefined;
    let layer: TextLayer | undefined;
    setError("");
    void pdf
      .getPage(number)
      .then(async (p) => {
        if (cancelled || !canvas.current || !text.current) return;
        const viewport = p.getViewport({ scale: factor });
        const output = Math.min(window.devicePixelRatio || 1, 2);
        const node = canvas.current;
        node.width = Math.floor(viewport.width * output);
        node.height = Math.floor(viewport.height * output);
        render = p.render({
          canvas: node,
          canvasContext: node.getContext("2d")!,
          viewport,
          transform: [output, 0, 0, output, 0, 0],
        });
        await render.promise;
        if (cancelled || !text.current) return;
        text.current.replaceChildren();
        text.current.style.setProperty("--scale-factor", String(factor));
        layer = new TextLayer({
          textContentSource: await p.getTextContent(),
          container: text.current,
          viewport,
        });
        await layer.render();
      })
      .catch((e) => {
        if (!cancelled && !String(e).includes("RenderingCancelled"))
          setError(String(e));
      });
    return () => {
      cancelled = true;
      render?.cancel();
      layer?.cancel();
    };
  }, [pdf, number, factor, active]);
  const pointAt = (e: React.MouseEvent<HTMLElement>): SyncPoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      page: number,
      x: (e.clientX - rect.left) / factor,
      y: (e.clientY - rect.top) / factor,
    };
  };
  const place = (part: Rect) => ({
    left: part.x * factor - 3,
    top: part.y * factor - 1,
    width: part.width * factor + 6,
    height: part.height * factor + 2,
  });
  return (
    <div
      className="pdf-page"
      data-page={number}
      ref={pageRef}
      style={{ width, height }}
      onClick={(e) => {
        // The end of a drag that selected text is not a click on a place.
        if (e.detail === 1 && window.getSelection()?.isCollapsed !== false) onPress?.(pointAt(e));
      }}
      onDoubleClick={(e) => onInverse?.(pointAt(e))}
      title={onInverse && "Double-click to jump to the source"}
    >
      {active && (
        <>
          <canvas ref={canvas} style={{ width: "100%", height: "100%" }} />
          <div ref={text} className="textLayer" />
        </>
      )}
      {light && (
        <div key={light.id} className="pdf-light" aria-hidden="true">
          <span style={place(light.line)} />
          {light.word.map((part, i) => (
            <span key={i} className="pdf-light-word" style={place(part)} />
          ))}
        </div>
      )}
      {error && <p className="pdf-error">{error}</p>}
    </div>
  );
}
