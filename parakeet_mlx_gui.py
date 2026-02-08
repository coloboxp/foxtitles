from __future__ import annotations

import datetime
import json
import os
import queue
import shutil
import subprocess
import sys
import threading
import argparse
from pathlib import Path

try:
    import tkinter as tk
    import tkinter.font as tkfont
    from tkinter import filedialog, messagebox, ttk

    TK_AVAILABLE = True
except Exception:
    TK_AVAILABLE = False
    tk = None  # type: ignore[assignment]
    tkfont = None  # type: ignore[assignment]
    filedialog = None  # type: ignore[assignment]
    messagebox = None  # type: ignore[assignment]
    ttk = None  # type: ignore[assignment]

DND_AVAILABLE = False
DND_FILES = None
TkinterDnD = None
if TK_AVAILABLE:
    try:
        from tkinterdnd2 import DND_FILES, TkinterDnD

        DND_AVAILABLE = True
    except Exception:
        DND_AVAILABLE = False
        DND_FILES = None
        TkinterDnD = None

import mlx.core as mx

from parakeet_mlx import AlignedResult, AlignedSentence, AlignedToken, from_pretrained
from parakeet_mlx.alignment import SentenceConfig
from parakeet_mlx.parakeet import Beam, DecodingConfig, Greedy


STATE_DIR = Path.home() / "Library" / "Application Support" / "Parakeet MLX"
STATE_FILE = STATE_DIR / "state.json"
MAX_RECENTS = 12
HANDOFF_DIR = Path.home() / "Documents" / "Foxtitles"
HANDOFF_FILE = HANDOFF_DIR / "last_output.json"

SUPPORTED_EXTS = (
    ".wav",
    ".mp3",
    ".m4a",
    ".flac",
    ".ogg",
    ".aac",
    ".mp4",
    ".mkv",
    ".mov",
)


def format_timestamp(seconds: float, always_include_hours: bool = True, decimal_marker: str = ",") -> str:
    milliseconds = round(seconds * 1000.0)
    hours = milliseconds // 3_600_000
    milliseconds %= 3_600_000
    minutes = milliseconds // 60_000
    milliseconds %= 60_000
    seconds = milliseconds // 1_000
    milliseconds %= 1_000
    hours_marker = f"{hours:02d}:" if always_include_hours or hours > 0 else ""
    return f"{hours_marker}{minutes:02d}:{seconds:02d}{decimal_marker}{milliseconds:03d}"


def to_txt(result: AlignedResult) -> str:
    return result.text.strip()


def to_srt(result: AlignedResult, highlight_words: bool = False) -> str:
    srt_content = []
    entry_index = 1
    if highlight_words:
        for sentence in result.sentences:
            for i, token in enumerate(sentence.tokens):
                start_time = format_timestamp(token.start, decimal_marker=",")
                end_time = format_timestamp(
                    token.end if token == sentence.tokens[-1] else sentence.tokens[i + 1].start,
                    decimal_marker=",",
                )
                text = ""
                for j, inner_token in enumerate(sentence.tokens):
                    if i == j:
                        text += inner_token.text.replace(
                            inner_token.text.strip(),
                            f"<u>{inner_token.text.strip()}</u>",
                        )
                    else:
                        text += inner_token.text
                srt_content.append(f"{entry_index}")
                srt_content.append(f"{start_time} --> {end_time}")
                srt_content.append(text.strip())
                srt_content.append("")
                entry_index += 1
    else:
        for sentence in result.sentences:
            start_time = format_timestamp(sentence.start, decimal_marker=",")
            end_time = format_timestamp(sentence.end, decimal_marker=",")
            srt_content.append(f"{entry_index}")
            srt_content.append(f"{start_time} --> {end_time}")
            srt_content.append(sentence.text.strip())
            srt_content.append("")
            entry_index += 1
    return "\n".join(srt_content)


def to_vtt(result: AlignedResult, highlight_words: bool = False) -> str:
    vtt_content = ["WEBVTT", ""]
    if highlight_words:
        for sentence in result.sentences:
            for i, token in enumerate(sentence.tokens):
                start_time = format_timestamp(token.start, decimal_marker=".")
                end_time = format_timestamp(
                    token.end if token == sentence.tokens[-1] else sentence.tokens[i + 1].start,
                    decimal_marker=".",
                )
                text_line = ""
                for j, inner_token in enumerate(sentence.tokens):
                    if i == j:
                        text_line += inner_token.text.replace(
                            inner_token.text.strip(),
                            f"<b>{inner_token.text.strip()}</b>",
                        )
                    else:
                        text_line += inner_token.text
                vtt_content.append(f"{start_time} --> {end_time}")
                vtt_content.append(text_line.strip())
                vtt_content.append("")
    else:
        for sentence in result.sentences:
            start_time = format_timestamp(sentence.start, decimal_marker=".")
            end_time = format_timestamp(sentence.end, decimal_marker=".")
            vtt_content.append(f"{start_time} --> {end_time}")
            vtt_content.append(sentence.text.strip())
            vtt_content.append("")
    return "\n".join(vtt_content)


def _aligned_token_to_dict(token: AlignedToken) -> dict:
    return {
        "text": token.text,
        "start": round(token.start, 3),
        "end": round(token.end, 3),
        "duration": round(token.duration, 3),
        "confidence": round(token.confidence, 3),
    }


def _aligned_sentence_to_dict(sentence: AlignedSentence) -> dict:
    return {
        "text": sentence.text,
        "start": round(sentence.start, 3),
        "end": round(sentence.end, 3),
        "duration": round(sentence.duration, 3),
        "confidence": round(sentence.confidence, 3),
        "tokens": [_aligned_token_to_dict(token) for token in sentence.tokens],
    }


def to_json(result: AlignedResult) -> str:
    output_dict = {
        "text": result.text,
        "sentences": [_aligned_sentence_to_dict(sentence) for sentence in result.sentences],
    }
    return json_dumps(output_dict)


def json_dumps(data: dict) -> str:
    return json.dumps(data, indent=2, ensure_ascii=False)


def _configure_tcl_tk() -> None:
    if sys.platform != "darwin":
        return
    if os.environ.get("TCL_LIBRARY") and os.environ.get("TK_LIBRARY"):
        return

    candidates: list[tuple[Path, Path]] = []
    if getattr(sys, "frozen", False):
        base = Path(getattr(sys, "_MEIPASS", ""))
        candidates.append((base / "tcl8.6", base / "tk8.6"))
        candidates.append((base / "lib" / "tcl8.6", base / "lib" / "tk8.6"))

    base_prefix = Path(sys.base_prefix)
    candidates.append((base_prefix / "lib" / "tcl8.6", base_prefix / "lib" / "tk8.6"))
    executable_base = Path(sys.executable).resolve().parent.parent
    candidates.append((executable_base / "lib" / "tcl8.6", executable_base / "lib" / "tk8.6"))

    for tcl_dir, tk_dir in candidates:
        if tcl_dir.exists() and tk_dir.exists():
            os.environ.setdefault("TCL_LIBRARY", str(tcl_dir))
            os.environ.setdefault("TK_LIBRARY", str(tk_dir))
            break


def _configure_ffmpeg() -> None:
    if os.environ.get("FFMPEG_BIN"):
        ffmpeg_path = Path(os.environ["FFMPEG_BIN"])
        if ffmpeg_path.exists():
            os.environ["PATH"] = f"{ffmpeg_path.parent}{os.pathsep}{os.environ.get('PATH', '')}"
        return

    candidates: list[Path] = []
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        candidates.append(exe_dir / "ffmpeg")
        meipass = Path(getattr(sys, "_MEIPASS", ""))
        if str(meipass):
            candidates.append(meipass / "ffmpeg")

    for candidate in candidates:
        if candidate.exists():
            os.environ["FFMPEG_BIN"] = str(candidate)
            os.environ["PATH"] = f"{candidate.parent}{os.pathsep}{os.environ.get('PATH', '')}"
            return

    system_ffmpeg = shutil.which("ffmpeg")
    if system_ffmpeg:
        os.environ["FFMPEG_BIN"] = system_ffmpeg


def write_handoff(output_dir: Path, processed: list[dict]) -> None:
    payload = {
        "output_dir": str(output_dir),
        "processed": processed,
        "updated_at": datetime.datetime.now().isoformat(),
    }
    HANDOFF_DIR.mkdir(parents=True, exist_ok=True)
    HANDOFF_FILE.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def cli_main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="foxtitles", add_help=True)
    parser.add_argument("--cli", action="store_true", help="Run headless transcription and exit.")
    parser.add_argument("--input", required=True, help="Audio/video file path.")
    parser.add_argument("--output-dir", required=True, help="Directory to write outputs into.")
    parser.add_argument("--model", default="mlx-community/parakeet-tdt-0.6b-v3", help="Parakeet MLX model id.")
    parser.add_argument("--cache-dir", default="", help="Optional model cache directory.")
    parser.add_argument("--fp32", action="store_true", help="Use FP32 (slower, more precise).")
    parser.add_argument("--decoding", choices=["beam", "greedy"], default="beam", help="Decoding strategy.")
    parser.add_argument("--beam-size", type=int, default=5, help="Beam size (beam decoding only).")
    parser.add_argument("--length-penalty", type=float, default=0.013, help="Beam length penalty.")
    parser.add_argument("--patience", type=float, default=3.5, help="Beam patience.")
    parser.add_argument("--duration-reward", type=float, default=0.67, help="Beam duration reward.")
    parser.add_argument("--max-words", type=int, default=0, help="Sentence split max words (0 uses default).")
    parser.add_argument("--silence-gap", type=float, default=-1.0, help="Sentence split silence gap seconds (-1 uses default).")
    parser.add_argument("--max-duration", type=float, default=-1.0, help="Sentence split max duration seconds (-1 uses default).")
    parser.add_argument("--local-attn", action="store_true", help="Enable local attention (memory saver).")
    parser.add_argument("--local-attn-ctx", type=int, default=256, help="Local attention context size.")
    parser.add_argument("--chunk-duration", type=float, default=120.0, help="Chunk duration in seconds (0 disables).")
    parser.add_argument("--overlap-duration", type=float, default=15.0, help="Chunk overlap duration in seconds.")
    parser.add_argument("--output-format", choices=["srt", "vtt", "txt", "json", "all"], default="srt")
    parser.add_argument("--template", default="{filename}", help="Output base name template.")
    args = parser.parse_args(argv)

    _configure_ffmpeg()
    _configure_tcl_tk()

    input_path = Path(args.input).expanduser().resolve()
    if not input_path.exists():
        print(f"ERROR: input not found: {input_path}", file=sys.stderr)
        return 2

    output_dir = Path(args.output_dir).expanduser().resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    model_id = args.model.strip()
    cache_dir = args.cache_dir.strip() or None
    dtype = mx.float32 if args.fp32 else mx.bfloat16

    model = from_pretrained(model_id, dtype=dtype, cache_dir=cache_dir)
    if args.local_attn:
        model.encoder.set_attention_model("rel_pos_local_attn", (int(args.local_attn_ctx), int(args.local_attn_ctx)))
    chunk_duration = None if args.chunk_duration <= 0 else float(args.chunk_duration)

    sentence = SentenceConfig(
        max_words=None if args.max_words <= 0 else int(args.max_words),
        silence_gap=None if args.silence_gap < 0 else float(args.silence_gap),
        max_duration=None if args.max_duration < 0 else float(args.max_duration),
    )
    decoding = (
        Beam(
            beam_size=int(args.beam_size),
            length_penalty=float(args.length_penalty),
            patience=float(args.patience),
            duration_reward=float(args.duration_reward),
        )
        if args.decoding == "beam"
        else Greedy()
    )
    decoding_config = DecodingConfig(decoding=decoding, sentence=sentence)

    result: AlignedResult = model.transcribe(
        input_path,
        dtype=dtype,
        chunk_duration=chunk_duration,
        overlap_duration=float(args.overlap_duration),
        decoding_config=decoding_config,
    )

    formatters = {
        "txt": to_txt,
        "srt": lambda r: to_srt(r, highlight_words=False),
        "vtt": lambda r: to_vtt(r, highlight_words=False),
        "json": to_json,
    }
    if args.output_format == "all":
        formats_to_generate = list(formatters.keys())
    else:
        formats_to_generate = [args.output_format]

    template_vars = {
        "filename": input_path.stem,
        "parent": str(input_path.parent),
        "date": datetime.datetime.now().strftime("%Y%m%d"),
        "index": "1",
    }
    output_basename = (args.template.strip() or "{filename}").format(**template_vars)

    output_map: dict[str, str] = {}
    for fmt in formats_to_generate:
        formatter = formatters[fmt]
        content = formatter(result)
        output_filename = Path(f"{output_basename}.{fmt}")
        output_path = output_filename if output_filename.is_absolute() else output_dir / output_filename
        output_path.write_text(content, encoding="utf-8")
        output_map[fmt] = str(output_path)

    processed = [{"input": str(input_path), "outputs": output_map}]
    write_handoff(output_dir, processed)
    # Print something useful for callers (AE can ignore).
    print(json.dumps({"ok": True, "outputs": output_map, "handoff": str(HANDOFF_FILE)}))
    return 0


class ParakeetGuiApp:
    def __init__(self, root: tk.Tk, *, dnd_available: bool = False) -> None:
        self.root = root
        self.root.title("🦊 Foxtitles")
        self.root.geometry("980x780")
        self.root.minsize(900, 700)

        self.queue: queue.Queue[dict] = queue.Queue()
        self.worker: threading.Thread | None = None
        self.cancel_event = threading.Event()
        self.is_busy = False

        self.files: list[Path] = []
        self.dnd_available = dnd_available
        self.output_index: dict[Path, dict[str, Path]] = {}
        self.selected_path: Path | None = None
        self.state = self._load_state()
        self.recent_files = self._sanitize_recent(self.state.get("recent_files"))

        self._apply_theme()
        self._build_ui()
        self._poll_queue()

    def _apply_theme(self) -> None:
        self._force_light_mode()
        self.colors = {
            "bg": "#f2f2f7",
            "card": "#ffffff",
            "border": "#d8d8df",
            "text": "#111111",
            "muted": "#6e6e73",
            "accent": "#007aff",
            "accent_light": "#dbe8ff",
            "log_bg": "#f7f7fa",
        }
        self.root.configure(bg=self.colors["bg"])

        available_fonts = set(tkfont.families())
        base_family = "SF Pro Text" if "SF Pro Text" in available_fonts else "Helvetica Neue"
        log_family = "Menlo" if "Menlo" in available_fonts else base_family
        self.fonts = {
            "title": tkfont.Font(family=base_family, size=20, weight="bold"),
            "subtitle": tkfont.Font(family=base_family, size=12),
            "section": tkfont.Font(family=base_family, size=12, weight="bold"),
            "label": tkfont.Font(family=base_family, size=11),
            "small": tkfont.Font(family=base_family, size=10),
            "button": tkfont.Font(family=base_family, size=11, weight="bold"),
            "log": tkfont.Font(family=log_family, size=10),
        }

        style = ttk.Style()
        theme_names = style.theme_names()
        preferred_theme = "clam" if "clam" in theme_names else style.theme_use()
        style.theme_use(preferred_theme)
        style.configure(".", font=self.fonts["label"], foreground=self.colors["text"])
        style.configure("TButton", font=self.fonts["label"], padding=(10, 4))
        style.configure("TCheckbutton", font=self.fonts["label"], background=self.colors["card"])
        style.configure("TRadiobutton", font=self.fonts["label"], background=self.colors["card"])
        style.configure("TEntry", font=self.fonts["label"], fieldbackground="#ffffff", foreground=self.colors["text"])
        style.configure("TCombobox", font=self.fonts["label"], fieldbackground="#ffffff", foreground=self.colors["text"])
        style.configure("TProgressbar", thickness=8, troughcolor=self.colors["border"], background=self.colors["accent"])

        style.map(
            "TButton",
            background=[("active", "#e9eefc"), ("pressed", "#dbe8ff")],
            foreground=[("disabled", self.colors["muted"])],
        )
        style.map(
            "TCheckbutton",
            foreground=[("disabled", self.colors["muted"])],
        )
        style.map(
            "TRadiobutton",
            foreground=[("disabled", self.colors["muted"])],
        )
        style.map(
            "TEntry",
            fieldbackground=[("disabled", "#f0f0f4")],
            foreground=[("disabled", self.colors["muted"])],
        )
        style.map(
            "TCombobox",
            fieldbackground=[("readonly", "#ffffff"), ("disabled", "#f0f0f4")],
            foreground=[("readonly", self.colors["text"]), ("disabled", self.colors["muted"])],
        )

    def _force_light_mode(self) -> None:
        if sys.platform != "darwin":
            return
        for appearance in ("light", "aqua"):
            try:
                self.root.tk.call(
                    "tk::unsupported::MacWindowStyle",
                    "style",
                    self.root._w,
                    appearance,
                )
                break
            except tk.TclError:
                continue

    def _build_ui(self) -> None:
        main = tk.Frame(self.root, bg=self.colors["bg"])
        main.grid(row=0, column=0, sticky="nsew", padx=16, pady=16)

        self.root.rowconfigure(0, weight=1)
        self.root.columnconfigure(0, weight=1)
        main.columnconfigure(0, weight=1, uniform="col")
        main.columnconfigure(1, weight=1, uniform="col")
        main.rowconfigure(7, weight=1)

        header = tk.Frame(main, bg=self.colors["bg"])
        header.grid(row=0, column=0, columnspan=2, sticky="ew", pady=(0, 6))
        header.columnconfigure(0, weight=1)
        tk.Label(
            header,
            text="🦊 Foxtitles",
            font=self.fonts["title"],
            bg=self.colors["bg"],
            fg=self.colors["text"],
        ).grid(row=0, column=0, sticky="w")
        tk.Label(
            header,
            text="Transcribe audio and video locally with clean defaults and full control.",
            font=self.fonts["subtitle"],
            bg=self.colors["bg"],
            fg=self.colors["muted"],
        ).grid(row=1, column=0, sticky="w")

        input_body = self._card(main, "Input", row=1, column=0, colspan=2)
        input_body.columnconfigure(0, weight=1)
        input_body.rowconfigure(1, weight=1)
        if self.dnd_available:
            tip_text = "Add files or a folder. Drag and drop onto the list to import quickly."
        else:
            tip_text = "Add files or a folder. Drag and drop requires tkinterdnd2."
        self._muted_label(input_body, tip_text).grid(row=0, column=0, sticky="w", pady=(0, 6))

        list_frame = tk.Frame(input_body, bg=self.colors["card"])
        list_frame.grid(row=1, column=0, sticky="nsew")
        list_frame.columnconfigure(0, weight=1)
        list_frame.rowconfigure(0, weight=1)
        self.files_list = tk.Listbox(
            list_frame,
            height=6,
            selectmode=tk.EXTENDED,
            bg=self.colors["card"],
            fg=self.colors["text"],
            highlightthickness=1,
            highlightbackground=self.colors["border"],
            selectbackground=self.colors["accent_light"],
            activestyle="none",
            relief="flat",
            bd=0,
        )
        self.files_list.grid(row=0, column=0, sticky="nsew")
        self.files_list.bind("<<ListboxSelect>>", self._on_file_select)
        scrollbar = ttk.Scrollbar(list_frame, orient="vertical", command=self.files_list.yview)
        scrollbar.grid(row=0, column=1, sticky="ns")
        self.files_list.configure(yscrollcommand=scrollbar.set)
        if self.dnd_available:
            self._enable_dnd()

        buttons = tk.Frame(input_body, bg=self.colors["card"])
        buttons.grid(row=2, column=0, sticky="ew", pady=(8, 0))
        buttons.columnconfigure(5, weight=1)
        self.add_files_button = self._primary_button(buttons, "Add Files", self._add_files)
        self.add_files_button.grid(row=0, column=0, padx=(0, 8))
        self.add_folder_button = ttk.Button(buttons, text="Add Folder", command=self._add_folder)
        self.add_folder_button.grid(row=0, column=1, padx=(0, 8))
        self.remove_button = ttk.Button(buttons, text="Remove", command=self._remove_selected)
        self.remove_button.grid(row=0, column=2, padx=(0, 8))
        self.clear_button = ttk.Button(buttons, text="Clear", command=self._clear_files)
        self.clear_button.grid(row=0, column=3, padx=(0, 8))
        self.file_count_var = tk.StringVar(value="0 files selected")
        tk.Label(
            buttons,
            textvariable=self.file_count_var,
            bg=self.colors["card"],
            fg=self.colors["muted"],
            font=self.fonts["small"],
        ).grid(row=0, column=5, sticky="e")

        recent_row = tk.Frame(input_body, bg=self.colors["card"])
        recent_row.grid(row=3, column=0, sticky="ew", pady=(8, 0))
        recent_row.columnconfigure(1, weight=1)
        self._label(recent_row, "Recent").grid(row=0, column=0, sticky="w", padx=(0, 8))
        self.recent_var = tk.StringVar(value="")
        self.recent_combo = ttk.Combobox(recent_row, textvariable=self.recent_var, values=[], state="readonly")
        self.recent_combo.grid(row=0, column=1, sticky="ew")
        self.add_recent_button = ttk.Button(recent_row, text="Add", command=self._add_recent_selected)
        self.add_recent_button.grid(row=0, column=2, padx=(8, 0))
        self.clear_recent_button = ttk.Button(recent_row, text="Clear", command=self._clear_recents)
        self.clear_recent_button.grid(row=0, column=3, padx=(8, 0))

        preview_body = self._card(main, "Preview & Results", row=2, column=0, colspan=2)
        preview_body.columnconfigure(1, weight=1)
        preview_body.rowconfigure(2, weight=1)

        self._label(preview_body, "Selected file").grid(row=0, column=0, sticky="w", pady=4)
        self.selected_file_var = tk.StringVar(value="None selected")
        tk.Label(
            preview_body,
            textvariable=self.selected_file_var,
            bg=self.colors["card"],
            fg=self.colors["muted"],
            font=self.fonts["small"],
            anchor="w",
            justify="left",
        ).grid(row=0, column=1, sticky="ew", pady=4)
        self.preview_button = ttk.Button(preview_body, text="Preview", command=self._preview_selected, state="disabled")
        self.preview_button.grid(row=0, column=2, padx=(8, 0))

        self._label(preview_body, "Transcription").grid(row=1, column=0, sticky="w", pady=(8, 4))
        self.result_format_var = tk.StringVar(value="")
        self.result_format_combo = ttk.Combobox(
            preview_body,
            textvariable=self.result_format_var,
            values=[],
            state="disabled",
            width=10,
        )
        self.result_format_combo.grid(row=1, column=1, sticky="w", pady=(8, 4))
        self.result_format_var.trace_add("write", lambda *_: self._load_result_text())
        self.open_output_button = ttk.Button(
            preview_body,
            text="Open Output Folder",
            command=self._open_output_folder,
            state="disabled",
        )
        self.open_output_button.grid(row=1, column=2, padx=(8, 0), pady=(8, 4))

        result_frame = tk.Frame(preview_body, bg=self.colors["card"])
        result_frame.grid(row=2, column=0, columnspan=3, sticky="nsew")
        result_frame.columnconfigure(0, weight=1)
        result_frame.rowconfigure(0, weight=1)
        self.results_text = tk.Text(
            result_frame,
            height=8,
            state="disabled",
            wrap="word",
            bg=self.colors["log_bg"],
            fg=self.colors["text"],
            bd=0,
            highlightthickness=1,
            highlightbackground=self.colors["border"],
            font=self.fonts["log"],
        )
        self.results_text.grid(row=0, column=0, sticky="nsew")
        results_scroll = ttk.Scrollbar(result_frame, orient="vertical", command=self.results_text.yview)
        results_scroll.grid(row=0, column=1, sticky="ns")
        self.results_text.configure(yscrollcommand=results_scroll.set)

        model_body = self._card(main, "Model & Output", row=3, column=0)
        model_body.columnconfigure(1, weight=1)
        row = 0
        self._label(model_body, "Model").grid(row=row, column=0, sticky="w", pady=4)
        self.model_var = tk.StringVar(value="mlx-community/parakeet-tdt-0.6b-v3")
        self.model_entry = ttk.Entry(model_body, textvariable=self.model_var)
        self.model_entry.grid(row=row, column=1, columnspan=2, sticky="ew", pady=4)
        row += 1
        self._muted_label(model_body, "Default model is recommended for most use cases.").grid(
            row=row, column=1, columnspan=2, sticky="w", pady=(0, 6)
        )
        row += 1
        self._label(model_body, "Cache dir").grid(row=row, column=0, sticky="w", pady=4)
        self.cache_dir_var = tk.StringVar()
        self.cache_entry = ttk.Entry(model_body, textvariable=self.cache_dir_var)
        self.cache_entry.grid(row=row, column=1, sticky="ew", pady=4)
        self.cache_browse_button = ttk.Button(model_body, text="Browse", command=self._choose_cache_dir)
        self.cache_browse_button.grid(row=row, column=2, padx=(8, 0))
        row += 1
        self._label(model_body, "Output dir").grid(row=row, column=0, sticky="w", pady=4)
        self.output_dir_var = tk.StringVar(value=str(Path.cwd()))
        self.output_entry = ttk.Entry(model_body, textvariable=self.output_dir_var)
        self.output_entry.grid(row=row, column=1, sticky="ew", pady=4)
        self.output_browse_button = ttk.Button(model_body, text="Browse", command=self._choose_output_dir)
        self.output_browse_button.grid(row=row, column=2, padx=(8, 0))
        row += 1
        self._label(model_body, "Output format").grid(row=row, column=0, sticky="w", pady=4)
        self.output_format_var = tk.StringVar(value="srt")
        self.output_format_combo = ttk.Combobox(
            model_body,
            textvariable=self.output_format_var,
            values=["srt", "vtt", "txt", "json", "all"],
            state="readonly",
        )
        self.output_format_combo.grid(row=row, column=1, sticky="w", pady=4)
        self.output_format_var.trace_add("write", lambda *_: self._toggle_highlight_option())
        row += 1
        self._label(model_body, "Template").grid(row=row, column=0, sticky="w", pady=4)
        self.output_template_var = tk.StringVar(value="{filename}")
        self.template_entry = ttk.Entry(model_body, textvariable=self.output_template_var)
        self.template_entry.grid(row=row, column=1, columnspan=2, sticky="ew", pady=4)
        row += 1
        self._muted_label(model_body, "Use {filename}, {parent}, {date}, {index}.").grid(
            row=row, column=1, columnspan=2, sticky="w", pady=(0, 6)
        )
        row += 1
        self.highlight_var = tk.BooleanVar(value=False)
        self.highlight_check = ttk.Checkbutton(
            model_body,
            text="Highlight words in SRT/VTT",
            variable=self.highlight_var,
        )
        self.highlight_check.grid(row=row, column=0, columnspan=2, sticky="w", pady=(2, 0))

        process_body = self._card(main, "Processing", row=3, column=1)
        process_body.columnconfigure(1, weight=1)
        row = 0
        self._label(process_body, "Decoding").grid(row=row, column=0, sticky="w", pady=4)
        decoding_row = tk.Frame(process_body, bg=self.colors["card"])
        decoding_row.grid(row=row, column=1, sticky="w", pady=4)
        self.decoding_var = tk.StringVar(value="beam")
        self.decoding_greedy_radio = ttk.Radiobutton(
            decoding_row,
            text="Greedy",
            variable=self.decoding_var,
            value="greedy",
            command=self._toggle_beam_fields,
        )
        self.decoding_greedy_radio.grid(row=0, column=0, padx=(0, 16))
        self.decoding_beam_radio = ttk.Radiobutton(
            decoding_row,
            text="Beam",
            variable=self.decoding_var,
            value="beam",
            command=self._toggle_beam_fields,
        )
        self.decoding_beam_radio.grid(row=0, column=1)
        row += 1
        self._muted_label(process_body, "Beam is slower but can improve accuracy.").grid(
            row=row, column=1, sticky="w", pady=(0, 6)
        )
        row += 1
        self.beam_frame = tk.Frame(process_body, bg=self.colors["card"])
        self.beam_frame.grid(row=row, column=0, columnspan=2, sticky="ew", pady=(0, 8))
        self.beam_frame.columnconfigure(1, weight=1)
        self._label(self.beam_frame, "Beam size").grid(row=0, column=0, sticky="w", pady=4)
        self.beam_size_var = tk.StringVar(value="5")
        self.beam_size_entry = ttk.Entry(self.beam_frame, textvariable=self.beam_size_var, width=8)
        self.beam_size_entry.grid(row=0, column=1, sticky="w", pady=4)
        self._label(self.beam_frame, "Length penalty").grid(row=1, column=0, sticky="w", pady=4)
        self.length_penalty_var = tk.StringVar(value="0.013")
        self.length_penalty_entry = ttk.Entry(self.beam_frame, textvariable=self.length_penalty_var, width=8)
        self.length_penalty_entry.grid(row=1, column=1, sticky="w", pady=4)
        self._label(self.beam_frame, "Patience").grid(row=2, column=0, sticky="w", pady=4)
        self.patience_var = tk.StringVar(value="3.5")
        self.patience_entry = ttk.Entry(self.beam_frame, textvariable=self.patience_var, width=8)
        self.patience_entry.grid(row=2, column=1, sticky="w", pady=4)
        self._label(self.beam_frame, "Duration reward").grid(row=3, column=0, sticky="w", pady=4)
        self.duration_reward_var = tk.StringVar(value="0.67")
        self.duration_reward_entry = ttk.Entry(self.beam_frame, textvariable=self.duration_reward_var, width=8)
        self.duration_reward_entry.grid(row=3, column=1, sticky="w", pady=4)
        row += 1
        self.chunking_var = tk.BooleanVar(value=True)
        self.chunk_toggle = ttk.Checkbutton(
            process_body,
            text="Enable chunking (recommended for long audio)",
            variable=self.chunking_var,
            command=self._toggle_chunking_fields,
        )
        self.chunk_toggle.grid(row=row, column=0, columnspan=2, sticky="w", pady=(2, 0))
        row += 1
        self.chunk_frame = tk.Frame(process_body, bg=self.colors["card"])
        self.chunk_frame.grid(row=row, column=0, columnspan=2, sticky="ew", pady=(4, 0))
        self.chunk_frame.columnconfigure(1, weight=1)
        self._label(self.chunk_frame, "Chunk duration (sec)").grid(row=0, column=0, sticky="w", pady=4)
        self.chunk_duration_var = tk.StringVar(value="120")
        self.chunk_duration_entry = ttk.Entry(self.chunk_frame, textvariable=self.chunk_duration_var, width=8)
        self.chunk_duration_entry.grid(row=0, column=1, sticky="w", pady=4)
        self._label(self.chunk_frame, "Overlap duration (sec)").grid(row=1, column=0, sticky="w", pady=4)
        self.overlap_duration_var = tk.StringVar(value="15")
        self.overlap_duration_entry = ttk.Entry(self.chunk_frame, textvariable=self.overlap_duration_var, width=8)
        self.overlap_duration_entry.grid(row=1, column=1, sticky="w", pady=4)

        toggle_row = tk.Frame(main, bg=self.colors["bg"])
        toggle_row.grid(row=4, column=0, columnspan=2, sticky="ew", pady=(6, 0))
        self.show_advanced_var = tk.BooleanVar(value=False)
        self.show_advanced_toggle = ttk.Checkbutton(
            toggle_row,
            text="Show advanced settings",
            variable=self.show_advanced_var,
            command=self._toggle_advanced,
        )
        self.show_advanced_toggle.grid(row=0, column=0, sticky="w")

        self.advanced_container = tk.Frame(main, bg=self.colors["bg"])
        self.advanced_container.grid(row=5, column=0, columnspan=2, sticky="nsew")
        self.advanced_container.columnconfigure(0, weight=1, uniform="adv")
        self.advanced_container.columnconfigure(1, weight=1, uniform="adv")

        sentence_body = self._card(self.advanced_container, "Sentence Splitting", row=0, column=0)
        sentence_body.columnconfigure(1, weight=1)
        self._muted_label(sentence_body, "Leave blank to use defaults.").grid(row=0, column=0, columnspan=2, sticky="w", pady=(0, 6))
        self._label(sentence_body, "Max words").grid(row=1, column=0, sticky="w", pady=4)
        self.max_words_var = tk.StringVar(value="")
        self.max_words_entry = ttk.Entry(sentence_body, textvariable=self.max_words_var, width=10)
        self.max_words_entry.grid(row=1, column=1, sticky="w", pady=4)
        self._label(sentence_body, "Silence gap (sec)").grid(row=2, column=0, sticky="w", pady=4)
        self.silence_gap_var = tk.StringVar(value="")
        self.silence_gap_entry = ttk.Entry(sentence_body, textvariable=self.silence_gap_var, width=10)
        self.silence_gap_entry.grid(row=2, column=1, sticky="w", pady=4)
        self._label(sentence_body, "Max duration (sec)").grid(row=3, column=0, sticky="w", pady=4)
        self.max_duration_var = tk.StringVar(value="")
        self.max_duration_entry = ttk.Entry(sentence_body, textvariable=self.max_duration_var, width=10)
        self.max_duration_entry.grid(row=3, column=1, sticky="w", pady=4)

        precision_body = self._card(self.advanced_container, "Precision & Attention", row=0, column=1)
        precision_body.columnconfigure(1, weight=1)
        self.fp32_var = tk.BooleanVar(value=False)
        self.fp32_check = ttk.Checkbutton(
            precision_body,
            text="Use FP32 (slower, more precise)",
            variable=self.fp32_var,
        )
        self.fp32_check.grid(row=0, column=0, columnspan=2, sticky="w", pady=(0, 6))
        self.local_attention_var = tk.BooleanVar(value=False)
        self.local_attention_check = ttk.Checkbutton(
            precision_body,
            text="Enable local attention (memory saver)",
            variable=self.local_attention_var,
            command=self._toggle_local_attention,
        )
        self.local_attention_check.grid(row=1, column=0, columnspan=2, sticky="w", pady=(0, 6))
        self._label(precision_body, "Context size").grid(row=2, column=0, sticky="w", pady=4)
        self.local_attention_ctx_var = tk.StringVar(value="256")
        self.local_attention_ctx_entry = ttk.Entry(precision_body, textvariable=self.local_attention_ctx_var, width=8)
        self.local_attention_ctx_entry.grid(row=2, column=1, sticky="w", pady=4)

        run_body = self._card(main, "Run", row=6, column=0, colspan=2)
        run_body.columnconfigure(2, weight=1)
        run_body.columnconfigure(3, weight=0)
        self.run_button = self._primary_button(run_body, "Start Transcription", self._start_transcription)
        self.run_button.grid(row=0, column=0, sticky="w")
        self.cancel_button = ttk.Button(run_body, text="Stop", command=self._cancel_transcription, state="disabled")
        self.cancel_button.grid(row=0, column=1, sticky="w", padx=(10, 0))
        self.status_var = tk.StringVar(value="Ready")
        self.status_label = tk.Label(
            run_body,
            textvariable=self.status_var,
            bg=self.colors["card"],
            fg=self.colors["muted"],
            font=self.fonts["small"],
        )
        self.status_label.grid(row=0, column=2, sticky="w", padx=(12, 0))
        self.busy_bar = ttk.Progressbar(run_body, mode="indeterminate", length=120)
        self.busy_bar.grid(row=0, column=3, sticky="e", padx=(12, 0))
        self.busy_bar.grid_remove()
        self.progress = ttk.Progressbar(run_body, mode="determinate")
        self.progress.grid(row=1, column=0, columnspan=3, sticky="ew", pady=(8, 0))

        log_body = self._card(main, "Activity", row=7, column=0, colspan=2)
        log_body.columnconfigure(0, weight=1)
        log_body.rowconfigure(1, weight=1)
        toolbar = tk.Frame(log_body, bg=self.colors["card"])
        toolbar.grid(row=0, column=0, sticky="ew")
        ttk.Button(toolbar, text="Clear Log", command=self._clear_log).grid(row=0, column=0, sticky="w")
        self.log_text = tk.Text(
            log_body,
            height=10,
            state="disabled",
            wrap="word",
            bg=self.colors["log_bg"],
            fg=self.colors["text"],
            bd=0,
            highlightthickness=1,
            highlightbackground=self.colors["border"],
            font=self.fonts["log"],
        )
        self.log_text.grid(row=1, column=0, sticky="nsew", pady=(8, 0))

        self._toggle_beam_fields()
        self._toggle_chunking_fields()
        self._toggle_local_attention()
        self._toggle_highlight_option()
        self._toggle_advanced()
        self._update_file_count()
        self._update_recent_combo()
        self._set_results_text("Select a file to preview or view results.")
        self.busy_widgets = [
            self.add_files_button,
            self.add_folder_button,
            self.remove_button,
            self.clear_button,
            self.recent_combo,
            self.add_recent_button,
            self.clear_recent_button,
            self.model_entry,
            self.cache_entry,
            self.cache_browse_button,
            self.output_entry,
            self.output_browse_button,
            self.output_format_combo,
            self.template_entry,
            self.highlight_check,
            self.decoding_greedy_radio,
            self.decoding_beam_radio,
            self.beam_size_entry,
            self.length_penalty_entry,
            self.patience_entry,
            self.duration_reward_entry,
            self.chunk_toggle,
            self.chunk_duration_entry,
            self.overlap_duration_entry,
            self.show_advanced_toggle,
            self.max_words_entry,
            self.silence_gap_entry,
            self.max_duration_entry,
            self.fp32_check,
            self.local_attention_check,
            self.local_attention_ctx_entry,
        ]

    def _card(self, parent: tk.Widget, title: str, row: int, column: int, colspan: int = 1) -> tk.Frame:
        card = tk.Frame(
            parent,
            bg=self.colors["card"],
            highlightbackground=self.colors["border"],
            highlightthickness=1,
            bd=0,
        )
        card.grid(row=row, column=column, columnspan=colspan, sticky="nsew", padx=6, pady=6)
        card.columnconfigure(0, weight=1)
        tk.Label(
            card,
            text=title,
            bg=self.colors["card"],
            fg=self.colors["text"],
            font=self.fonts["section"],
        ).grid(row=0, column=0, sticky="w", padx=12, pady=(10, 4))
        body = tk.Frame(card, bg=self.colors["card"])
        body.grid(row=1, column=0, sticky="nsew", padx=12, pady=(0, 12))
        body.columnconfigure(0, weight=1)
        return body

    def _label(self, parent: tk.Widget, text: str) -> tk.Label:
        return tk.Label(parent, text=text, bg=self.colors["card"], fg=self.colors["text"], font=self.fonts["label"])

    def _muted_label(self, parent: tk.Widget, text: str) -> tk.Label:
        return tk.Label(parent, text=text, bg=self.colors["card"], fg=self.colors["muted"], font=self.fonts["small"])

    def _primary_button(self, parent: tk.Widget, text: str, command: callable) -> tk.Button:
        return tk.Button(
            parent,
            text=text,
            command=command,
            bg=self.colors["accent"],
            fg="white",
            activebackground=self.colors["accent"],
            activeforeground="white",
            relief="flat",
            padx=16,
            pady=6,
            bd=0,
            font=self.fonts["button"],
        )

    def _load_state(self) -> dict:
        if not STATE_FILE.exists():
            return {}
        try:
            return json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except Exception:
            return {}

    def _save_state(self) -> None:
        try:
            STATE_DIR.mkdir(parents=True, exist_ok=True)
            STATE_FILE.write_text(json.dumps(self.state, indent=2), encoding="utf-8")
        except Exception:
            return

    @staticmethod
    def _sanitize_recent(value: object) -> list[str]:
        if not isinstance(value, list):
            return []
        clean = []
        for item in value:
            if isinstance(item, str) and item not in clean:
                clean.append(item)
        return clean[:MAX_RECENTS]

    def _update_recent_combo(self) -> None:
        values = self.recent_files
        self.recent_combo.configure(values=values)
        if values:
            if self.recent_var.get() not in values:
                self.recent_var.set(values[0])
            self.add_recent_button.configure(state="normal")
            self.clear_recent_button.configure(state="normal")
            self.recent_combo.configure(state="readonly")
        else:
            self.recent_var.set("")
            self.add_recent_button.configure(state="disabled")
            self.clear_recent_button.configure(state="disabled")
            self.recent_combo.configure(state="disabled")

    def _add_recent_path(self, path: Path) -> None:
        path_str = str(path)
        if path_str in self.recent_files:
            self.recent_files.remove(path_str)
        self.recent_files.insert(0, path_str)
        self.recent_files = self.recent_files[:MAX_RECENTS]
        self.state["recent_files"] = self.recent_files
        self._save_state()
        self._update_recent_combo()

    def _remove_recent(self, path_str: str) -> None:
        if path_str in self.recent_files:
            self.recent_files.remove(path_str)
            self.state["recent_files"] = self.recent_files
            self._save_state()
            self._update_recent_combo()

    def _add_recent_selected(self) -> None:
        value = self.recent_var.get().strip()
        if not value:
            return
        path = Path(value)
        if not path.exists():
            messagebox.showwarning("Missing file", "That file no longer exists on disk.")
            self._remove_recent(value)
            return
        self._add_path(path)

    def _clear_recents(self) -> None:
        self.recent_files = []
        self.state["recent_files"] = []
        self._save_state()
        self._update_recent_combo()

    def _enable_dnd(self) -> None:
        if not self.dnd_available:
            return
        self.files_list.drop_target_register(DND_FILES)
        self.files_list.dnd_bind("<<Drop>>", self._on_drop_files)

    def _on_drop_files(self, event: tk.Event) -> None:
        for path in self._parse_dnd_paths(event.data):
            self._add_path(path)

    def _parse_dnd_paths(self, data: str) -> list[Path]:
        paths = []
        for raw in self.root.tk.splitlist(data):
            raw = raw.strip()
            if raw.startswith("{") and raw.endswith("}"):
                raw = raw[1:-1]
            if raw.startswith("file://"):
                raw = raw[7:]
            raw = raw.replace("\r", "").replace("\n", "")
            paths.append(Path(raw))
        return paths

    @staticmethod
    def _is_supported_file(path: Path) -> bool:
        return path.suffix.lower() in SUPPORTED_EXTS

    def _add_path(self, path: Path) -> None:
        if path.is_dir():
            self._add_folder_path(path)
        else:
            self._add_file(path)

    def _iter_supported_files(self, folder: Path):
        for path in folder.rglob("*"):
            if path.is_file() and self._is_supported_file(path):
                yield path

    def _add_folder_path(self, folder: Path) -> None:
        added = 0
        for path in self._iter_supported_files(folder):
            if self._add_file(path):
                added += 1
        if added == 0:
            self._log(f"No supported media found in {folder}")

    def _toggle_beam_fields(self) -> None:
        is_beam = self.decoding_var.get() == "beam"
        state = "normal" if is_beam else "disabled"
        for widget in (
            self.beam_size_entry,
            self.length_penalty_entry,
            self.patience_entry,
            self.duration_reward_entry,
        ):
            widget.configure(state=state)
        if is_beam:
            self.beam_frame.grid()
        else:
            self.beam_frame.grid_remove()

    def _toggle_chunking_fields(self) -> None:
        state = "normal" if self.chunking_var.get() else "disabled"
        for widget in (self.chunk_duration_entry, self.overlap_duration_entry):
            widget.configure(state=state)

    def _toggle_local_attention(self) -> None:
        state = "normal" if self.local_attention_var.get() else "disabled"
        self.local_attention_ctx_entry.configure(state=state)

    def _toggle_highlight_option(self) -> None:
        output_format = self.output_format_var.get().strip().lower()
        enabled = output_format in {"srt", "vtt", "all"}
        self.highlight_check.configure(state="normal" if enabled else "disabled")
        if not enabled:
            self.highlight_var.set(False)

    def _toggle_advanced(self) -> None:
        if self.show_advanced_var.get():
            self.advanced_container.grid()
        else:
            self.advanced_container.grid_remove()

    def _update_file_count(self) -> None:
        count = len(self.files)
        label = "file" if count == 1 else "files"
        self.file_count_var.set(f"{count} {label} selected")

    def _set_busy(self, busy: bool) -> None:
        self.is_busy = busy
        state = "disabled" if busy else "normal"
        for widget in self.busy_widgets:
            try:
                widget.configure(state=state)
            except tk.TclError:
                continue

        self.run_button.configure(state="disabled" if busy else "normal")
        self.cancel_button.configure(state="normal" if busy else "disabled")
        if busy:
            self.busy_bar.grid()
            self.busy_bar.start(12)
            self.root.configure(cursor="watch")
        else:
            self.busy_bar.stop()
            self.busy_bar.grid_remove()
            self.root.configure(cursor="")
            self._toggle_beam_fields()
            self._toggle_chunking_fields()
            self._toggle_local_attention()
            self._toggle_highlight_option()
            self._toggle_advanced()

    def _set_results_text(self, text: str) -> None:
        self.results_text.configure(state="normal")
        self.results_text.delete("1.0", tk.END)
        self.results_text.insert(tk.END, text)
        self.results_text.configure(state="disabled")

    def _on_file_select(self, _event: tk.Event | None = None) -> None:
        selection = self.files_list.curselection()
        if not selection:
            self.selected_path = None
            self.selected_file_var.set("None selected")
            self.preview_button.configure(state="disabled")
            self.open_output_button.configure(state="disabled")
            self.result_format_combo.configure(values=[], state="disabled")
            self.result_format_var.set("")
            self._set_results_text("Select a file to preview or view results.")
            return

        self.selected_path = self.files[selection[0]]
        self.selected_file_var.set(str(self.selected_path))
        self.preview_button.configure(state="normal")
        self._refresh_results_for_selection()

    def _refresh_results_for_selection(self) -> None:
        if not self.selected_path:
            return
        outputs = self.output_index.get(self.selected_path)
        if not outputs:
            self.open_output_button.configure(state="disabled")
            self.result_format_combo.configure(values=[], state="disabled")
            self.result_format_var.set("")
            self._set_results_text("No outputs available yet.")
            return

        formats = sorted(outputs.keys())
        self.open_output_button.configure(state="normal")
        self.result_format_combo.configure(values=formats, state="readonly")
        if self.result_format_var.get() not in outputs:
            self.result_format_var.set(formats[0])
        else:
            self._load_result_text()

    def _load_result_text(self) -> None:
        if not self.selected_path:
            return
        fmt = self.result_format_var.get().strip()
        outputs = self.output_index.get(self.selected_path, {})
        output_path = outputs.get(fmt)
        if not output_path:
            return
        try:
            content = output_path.read_text(encoding="utf-8")
        except Exception as exc:
            self._set_results_text(f"Could not read {output_path}: {exc}")
            return
        self._set_results_text(content)

    def _preview_selected(self) -> None:
        if not self.selected_path:
            return
        self._open_path(self.selected_path)

    def _open_output_folder(self) -> None:
        if self.selected_path:
            outputs = self.output_index.get(self.selected_path)
            if outputs:
                first_path = next(iter(outputs.values()))
                self._open_path(first_path.parent)
                return
        output_dir = Path(self.output_dir_var.get().strip() or ".")
        self._open_path(output_dir)

    def _prompt_open_output_dir(self, output_dir: Path) -> None:
        if messagebox.askyesno("Open output folder?", f"Open {output_dir}?"):
            self._open_path(output_dir)

    def _open_path(self, path: Path) -> None:
        try:
            if sys.platform == "darwin":
                subprocess.run(["open", str(path)], check=False)
            elif sys.platform.startswith("win"):
                os.startfile(str(path))  # type: ignore[attr-defined]
            else:
                subprocess.run(["xdg-open", str(path)], check=False)
        except Exception as exc:
            messagebox.showerror("Open failed", str(exc))

    def _register_outputs(self, path_str: str, outputs: dict) -> None:
        path = Path(path_str)
        self.output_index[path] = {fmt: Path(value) for fmt, value in outputs.items()}
        if self.selected_path == path:
            self._refresh_results_for_selection()

    def _write_handoff(self, output_dir: Path, processed: list[dict]) -> None:
        try:
            write_handoff(output_dir, processed)
        except Exception as exc:
            self._log(f"Handoff write failed: {exc}")

    def _clear_log(self) -> None:
        self.log_text.configure(state="normal")
        self.log_text.delete("1.0", tk.END)
        self.log_text.configure(state="disabled")

    def _add_files(self) -> None:
        patterns = " ".join(f"*{ext}" for ext in SUPPORTED_EXTS)
        paths = filedialog.askopenfilenames(
            title="Select audio/video files",
            filetypes=[("Audio/Video", patterns), ("All files", "*.*")],
        )
        for path in paths:
            self._add_file(Path(path))

    def _add_folder(self) -> None:
        folder = filedialog.askdirectory(title="Select folder")
        if not folder:
            return
        self._add_folder_path(Path(folder))

    def _add_file(self, path: Path) -> bool:
        if not path.exists():
            self._log(f"Skipped missing file: {path}")
            return False
        if not self._is_supported_file(path):
            self._log(f"Skipped unsupported file: {path}")
            return False
        if path in self.files:
            self._add_recent_path(path)
            return False
        self.files.append(path)
        self.files_list.insert(tk.END, str(path))
        self._add_recent_path(path)
        self._update_file_count()
        return True

    def _remove_selected(self) -> None:
        selected = list(self.files_list.curselection())
        removed_paths = [self.files[index] for index in selected]
        for index in reversed(selected):
            self.files_list.delete(index)
            del self.files[index]
        for path in removed_paths:
            self.output_index.pop(path, None)
        self._update_file_count()
        self._on_file_select()

    def _clear_files(self) -> None:
        self.files_list.delete(0, tk.END)
        self.files.clear()
        self.output_index.clear()
        self._update_file_count()
        self.selected_path = None
        self.selected_file_var.set("None selected")
        self.preview_button.configure(state="disabled")
        self.open_output_button.configure(state="disabled")
        self.result_format_combo.configure(values=[], state="disabled")
        self.result_format_var.set("")
        self._set_results_text("Select a file to preview or view results.")

    def _choose_output_dir(self) -> None:
        folder = filedialog.askdirectory(title="Select output directory")
        if folder:
            self.output_dir_var.set(folder)

    def _choose_cache_dir(self) -> None:
        folder = filedialog.askdirectory(title="Select cache directory")
        if folder:
            self.cache_dir_var.set(folder)

    def _cancel_transcription(self) -> None:
        if self.worker and self.worker.is_alive():
            self.cancel_event.set()
            self.status_var.set("Stopping after current file...")
            self._log("Stopping after current file...")
            self.cancel_button.configure(state="disabled")

    def _validate_inputs(self) -> bool:
        if not self.model_var.get().strip():
            messagebox.showerror("Check settings", "Model cannot be empty.")
            return False
        output_format = self.output_format_var.get().strip().lower()
        if output_format not in {"srt", "vtt", "txt", "json", "all"}:
            messagebox.showerror("Check settings", "Output format is invalid.")
            return False
        try:
            if self.decoding_var.get() == "beam":
                self._require_int(self.beam_size_var.get(), "Beam size", min_value=1)
                self._require_float(self.length_penalty_var.get(), "Length penalty")
                self._require_float(self.patience_var.get(), "Patience", min_value=1.0)
                self._require_float(self.duration_reward_var.get(), "Duration reward", min_value=0.0, max_value=1.0)
            if self.chunking_var.get():
                self._require_float(self.chunk_duration_var.get(), "Chunk duration", min_value=0.1)
                self._require_float(self.overlap_duration_var.get(), "Overlap duration", min_value=0.0)
            if self.local_attention_var.get():
                self._require_int(self.local_attention_ctx_var.get(), "Context size", min_value=1)
            if self.max_words_var.get().strip():
                self._require_int(self.max_words_var.get(), "Max words", min_value=1)
            if self.silence_gap_var.get().strip():
                self._require_float(self.silence_gap_var.get(), "Silence gap", min_value=0.0)
            if self.max_duration_var.get().strip():
                self._require_float(self.max_duration_var.get(), "Max duration", min_value=0.0)
        except ValueError as exc:
            messagebox.showerror("Check settings", str(exc))
            return False
        return True

    @staticmethod
    def _require_int(value: str, label: str, min_value: int | None = None) -> int:
        try:
            parsed = int(value)
        except ValueError as exc:
            raise ValueError(f"{label} must be an integer.") from exc
        if min_value is not None and parsed < min_value:
            raise ValueError(f"{label} must be at least {min_value}.")
        return parsed

    @staticmethod
    def _require_float(value: str, label: str, min_value: float | None = None, max_value: float | None = None) -> float:
        try:
            parsed = float(value)
        except ValueError as exc:
            raise ValueError(f"{label} must be a number.") from exc
        if min_value is not None and parsed < min_value:
            raise ValueError(f"{label} must be at least {min_value}.")
        if max_value is not None and parsed > max_value:
            raise ValueError(f"{label} must be at most {max_value}.")
        return parsed

    def _start_transcription(self) -> None:
        if not self.files:
            messagebox.showwarning("No files", "Please add at least one file.")
            return

        if self.worker and self.worker.is_alive():
            messagebox.showinfo("Busy", "Transcription is already running.")
            return

        if not self._validate_inputs():
            return

        self.cancel_event.clear()
        self._set_busy(True)
        self.progress.configure(value=0, maximum=len(self.files))
        self.status_var.set("Loading model...")
        self._log("Starting transcription...")

        self.worker = threading.Thread(target=self._transcribe_worker, daemon=True)
        self.worker.start()

    def _transcribe_worker(self) -> None:
        try:
            model_id = self.model_var.get().strip()
            cache_dir = self.cache_dir_var.get().strip() or None
            dtype = mx.float32 if self.fp32_var.get() else mx.bfloat16

            self.queue.put({"type": "status", "text": f"Loading model: {model_id}"})
            model = from_pretrained(model_id, dtype=dtype, cache_dir=cache_dir)

            if self.local_attention_var.get():
                ctx = int(self.local_attention_ctx_var.get())
                model.encoder.set_attention_model("rel_pos_local_attn", (ctx, ctx))

            output_dir = Path(self.output_dir_var.get().strip() or ".")
            output_dir.mkdir(parents=True, exist_ok=True)

            output_format = self.output_format_var.get().strip().lower()
            output_template = self.output_template_var.get().strip() or "{filename}"
            highlight_words = self.highlight_var.get()

            decoding_config = DecodingConfig(
                decoding=Beam(
                    beam_size=int(self.beam_size_var.get()),
                    length_penalty=float(self.length_penalty_var.get()),
                    patience=float(self.patience_var.get()),
                    duration_reward=float(self.duration_reward_var.get()),
                )
                if self.decoding_var.get() == "beam"
                else Greedy(),
                sentence=SentenceConfig(
                    max_words=self._parse_optional_int(self.max_words_var.get()),
                    silence_gap=self._parse_optional_float(self.silence_gap_var.get()),
                    max_duration=self._parse_optional_float(self.max_duration_var.get()),
                ),
            )

            formatters = {
                "txt": to_txt,
                "srt": lambda r: to_srt(r, highlight_words=highlight_words),
                "vtt": lambda r: to_vtt(r, highlight_words=highlight_words),
                "json": to_json,
            }
            if output_format == "all":
                formats_to_generate = list(formatters.keys())
            elif output_format in formatters:
                formats_to_generate = [output_format]
            else:
                raise ValueError("Output format is invalid.")

            total = len(self.files)
            processed_outputs = []
            canceled = False
            for index, audio_path in enumerate(self.files, start=1):
                if self.cancel_event.is_set():
                    canceled = True
                    break

                self.queue.put({"type": "status", "text": f"Transcribing {audio_path.name} ({index}/{total})"})
                self.queue.put({"type": "progress", "value": index - 1})

                result: AlignedResult = model.transcribe(
                    audio_path,
                    dtype=dtype,
                    chunk_duration=self._parse_chunk_duration(),
                    overlap_duration=float(self.overlap_duration_var.get()),
                    decoding_config=decoding_config,
                )

                template_vars = {
                    "filename": audio_path.stem,
                    "parent": str(audio_path.parent),
                    "date": datetime.datetime.now().strftime("%Y%m%d"),
                    "index": str(index),
                }
                output_basename = output_template.format(**template_vars)

                output_map: dict[str, str] = {}
                for fmt in formats_to_generate:
                    formatter = formatters[fmt]
                    output_content = formatter(result)
                    output_filename = Path(f"{output_basename}.{fmt}")
                    output_path = output_filename if output_filename.is_absolute() else output_dir / output_filename
                    output_path.write_text(output_content, encoding="utf-8")
                    output_map[fmt] = str(output_path)
                    self.queue.put({"type": "log", "text": f"Saved {fmt.upper()}: {output_path}"})

                processed_outputs.append(
                    {
                        "input": str(audio_path),
                        "outputs": output_map,
                    }
                )
                self.queue.put({"type": "outputs", "path": str(audio_path), "outputs": output_map})
                self.queue.put({"type": "progress", "value": index})

            if canceled:
                self.queue.put({"type": "status", "text": "Stopped. Partial output saved."})
            else:
                self._write_handoff(output_dir, processed_outputs)
                self.queue.put({"type": "status", "text": f"Done. Outputs saved in {output_dir}"})
                self.queue.put({"type": "complete", "output_dir": str(output_dir)})
        except Exception as exc:
            self.queue.put({"type": "error", "text": str(exc)})
        finally:
            self.queue.put({"type": "done"})

    def _parse_chunk_duration(self) -> float | None:
        if not self.chunking_var.get():
            return None
        chunk_duration = float(self.chunk_duration_var.get())
        return None if chunk_duration == 0 else chunk_duration

    @staticmethod
    def _parse_optional_int(value: str) -> int | None:
        value = value.strip()
        return int(value) if value else None

    @staticmethod
    def _parse_optional_float(value: str) -> float | None:
        value = value.strip()
        return float(value) if value else None

    def _log(self, text: str) -> None:
        self.log_text.configure(state="normal")
        self.log_text.insert(tk.END, text + "\n")
        self.log_text.configure(state="disabled")
        self.log_text.see(tk.END)

    def _poll_queue(self) -> None:
        try:
            while True:
                item = self.queue.get_nowait()
                if item["type"] == "log":
                    self._log(item["text"])
                elif item["type"] == "status":
                    self.status_var.set(item["text"])
                elif item["type"] == "progress":
                    self.progress.configure(value=item["value"])
                elif item["type"] == "outputs":
                    self._register_outputs(item["path"], item["outputs"])
                elif item["type"] == "complete":
                    self._prompt_open_output_dir(Path(item["output_dir"]))
                elif item["type"] == "error":
                    self._log(f"Error: {item['text']}")
                    messagebox.showerror("Error", item["text"])
                elif item["type"] == "done":
                    self._set_busy(False)
        except queue.Empty:
            pass
        self.root.after(150, self._poll_queue)


def main() -> None:
    _configure_ffmpeg()
    _configure_tcl_tk()
    if "--cli" in sys.argv:
        raise SystemExit(cli_main(sys.argv[1:]))
    if not TK_AVAILABLE or tk is None:
        # This build is primarily used as a headless helper from After Effects (Foxtitles).
        # If a user double-clicks the app, avoid failing silently.
        msg = (
            "Foxtitles is installed.\n\n"
            "To use it in After Effects:\n"
            "1) Window -> Foxtitles\n"
            "2) Click Process\n\n"
            "If you are running from source and want the GUI, install a Python build that includes Tk."
        )
        if sys.platform == "darwin":
            try:
                subprocess.run(
                    [
                        "osascript",
                        "-e",
                        f'display dialog "{msg}" with title "Foxtitles" buttons {{"OK"}} default button "OK"',
                    ],
                    check=False,
                )
            except Exception:
                pass
        else:
            print(msg, file=sys.stderr)
        raise SystemExit(0)
    if DND_AVAILABLE and TkinterDnD is not None:
        root = TkinterDnD.Tk()
    else:
        root = tk.Tk()
    app = ParakeetGuiApp(root, dnd_available=DND_AVAILABLE)
    root.mainloop()


if __name__ == "__main__":
    main()
