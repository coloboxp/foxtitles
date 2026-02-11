/*
JK_SubtitleImport v0.1.2
Copyright 2018 Jakub Kowalski

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program.  If not, see <http://www.gnu.org/licenses/>.

This script will import SRT and create keyframed text layer with the same
parameters as selected template layer.

*/

var SRTFile = null;
var SRTFileName = "";
var templateSubLayer = null;
var newSubLayer = null;
// var newSourceText = "";
var subtitleSegment = []; // [subID, InTime, OutTime, subtitleText, numberOfLines, completeSegment, reachedEOF] // redundant?
var allSubtitles = [];
var subsTotal = 0;
var fps = 0;
var extendOrNot = null; // 0 - don't extend; 1 - extend
var warnIfSubsLonger = null
var layerMode = null; // 0 - single layer; 1 - separate layers
var preserveTemplateKeyframes = null;
var textLeading = 0;
var generatedLayers = [];
var styleLayerMap = [];
var scriptName = "Foxtitles";
var scriptVer = "0.1.4";
var SettingsSectionName = scriptName;
// Handoff JSON is written by the app after processing. Prefer the new name, fallback to old.
var handoffPath = Folder.myDocuments.fsName + "/Foxtitles/last_output.json";
var launcherPath = "";
var fitMode = 1; // 0 = none, 1 = wrap + shrink, 2 = one word per line
var sourceLayerMap = [];
var manualSourcePath = "";
var closeAfterProcess = false;
var GENERATED_COMMENT = "FoxtitlesGenerated";
var lastCliResult = null;

// CLI defaults (saved in AE settings).
var cliModelDefault = "mlx-community/parakeet-tdt-0.6b-v3";

// Fitting defaults (pixels + points). Conservative so subtitles don't touch edges.
var FIT_MARGIN_X = 80;
var FIT_MARGIN_Y = 80;
var FIT_MIN_FONT_SIZE = 10;
var FIT_PREFERRED_MAX_LINES = 2;
var FIT_HARD_MAX_LINES = 6;
var fitMeasurementAvailable = false;
var debugLogLines = [];
var debugLogMaxLines = 800;
var debugLogBox = null;
var SCRIPT_BUILD_MARKER = "COMPAT-H2";
var processBusy = false;

function pad2(n) {
  return (n < 10 ? "0" : "") + n;
}

function logTimestamp() {
  var d = new Date();
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " +
    pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
}

function shortText(str, maxLen) {
  var s = String(str || "");
  if (s.length <= maxLen) return s;
  return s.substring(0, maxLen) + "...";
}

function normalizeLogValue(v) {
  if (v === null || v === undefined) return "";
  try {
    if (v.toString) {
      return String(v.toString());
    }
  } catch (e0) {}
  try {
    return String(v);
  } catch (e1) {
    return "<unprintable>";
  }
}

function appendDebugLog(line) {
  var msg = "[" + logTimestamp() + "] " + normalizeLogValue(line);
  debugLogLines.push(msg);
  if (debugLogLines.length > debugLogMaxLines) {
    debugLogLines.splice(0, debugLogLines.length - debugLogMaxLines);
  }
  if (debugLogBox) {
    debugLogBox.text = debugLogLines.join("\n");
    try { debugLogBox.active = false; } catch (e0) {}
  }
}

function setDebugLogBox(ctrl) {
  debugLogBox = ctrl;
  if (debugLogBox) {
    debugLogBox.text = debugLogLines.join("\n");
  }
}

function clearDebugLog() {
  debugLogLines = [];
  if (debugLogBox) {
    debugLogBox.text = "";
  }
}

function describeError(err) {
  var parts = [];
  try { parts.push(normalizeLogValue(err)); } catch (e0) {}
  try { if (err && err.line !== undefined) parts.push("line=" + err.line); } catch (e1) {}
  try { if (err && err.fileName) parts.push("file=" + err.fileName); } catch (e2) {}
  try { if (err && err.source) parts.push("source=" + shortText(err.source, 240)); } catch (e3) {}
  try { if (err && err.stack) parts.push("stack=" + shortText(err.stack, 2400)); } catch (e4) {}
  return parts.join(" | ");
}

function saveDebugLogToFile() {
  var base = Folder(Folder.myDocuments.fsName + "/Foxtitles/Logs");
  if (!base.exists) {
    try { base.create(); } catch (e0) {}
  }
  if (!base.exists) {
    alert("Unable to create log directory:\n" + base.fsName);
    return null;
  }
  var d = new Date();
  var stamp = d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + "_" +
    pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  var f = File(base.fsName + "/foxtitles_ae_log_" + stamp + ".txt");
  if (!f.open("w")) {
    alert("Unable to write log file:\n" + f.fsName);
    return null;
  }
  f.encoding = "UTF-8";
  f.write(debugLogLines.join("\n"));
  f.close();
  return f;
}

function alertError(context, err) {
  var msg = "";
  try {
    msg = describeError(err);
  } catch (e) {
    msg = "Unknown error";
  }
  appendDebugLog("ERROR[" + context + "] " + msg);
  alert("Foxtitles error (" + context + "):\n" + msg);
}

function safeCall(context, fn) {
  appendDebugLog("Action start: " + context);
  try {
    var out = fn();
    appendDebugLog("Action done: " + context);
    return out;
  } catch (err) {
    appendDebugLog("Action failed: " + context + " -> " + describeError(err));
    alertError(context, err);
    return null;
  }
}

function setEnabledSafe(ctrl, enabled) {
  if (!ctrl) return;
  try { ctrl.enabled = enabled; } catch (e0) {}
}

function refreshUiNow() {
  try {
    if (w && w.layout) {
      w.layout.layout(true);
    }
  } catch (e0) {}
  try {
    if (w && w.update) {
      w.update();
    }
  } catch (e1) {}
}

function setProcessStatus(text) {
  try {
    if (w && w.grpProcessRowRun && w.grpProcessRowRun.status) {
      w.grpProcessRowRun.status.text = String(text || "");
    }
  } catch (e0) {}
}

function setProcessBusyState(busy, statusText) {
  processBusy = !!busy;
  var enabled = !processBusy;
  var status = statusText || (processBusy ? "Working..." : "Ready");

  setProcessStatus(status);

  try {
    if (w && w.grpProcessRowRun && w.grpProcessRowRun.butProcess) {
      w.grpProcessRowRun.butProcess.text = processBusy ? "Processing..." : "Process";
      w.grpProcessRowRun.butProcess.enabled = enabled;
    }
  } catch (e0) {}

  // Keep Log enabled so designers can inspect progress while processing.
  setEnabledSafe(dropSource, enabled);
  setEnabledSafe(w && w.grpProcessRowSource ? w.grpProcessRowSource.butSourceRefresh : null, enabled);
  setEnabledSafe(w && w.grpProcessRowSource ? w.grpProcessRowSource.butChooseFile : null, enabled);
  setEnabledSafe(w && w.grpProcessRowSource ? w.grpProcessRowSource.butClearFile : null, enabled);
  setEnabledSafe(w && w.grpProcessRowLauncher ? w.grpProcessRowLauncher.butChooseLauncher : null, enabled);
  setEnabledSafe(w && w.grpProcessRowRun ? w.grpProcessRowRun.butAdvanced : null, enabled);
  setEnabledSafe(checkCloseAfter, enabled);
  setEnabledSafe(dropInsertSimple, enabled);
  setEnabledSafe(dropFitSimple, enabled);
  setEnabledSafe(dropStyle, enabled);
  setEnabledSafe(w && w.grpStyle ? w.grpStyle.butRefresh : null, enabled);

  // Advanced controls
  setEnabledSafe(editCliModel, enabled);
  setEnabledSafe(checkCliFp32, enabled);
  setEnabledSafe(dropCliDecoding, enabled);
  setEnabledSafe(editCliBeamSize, enabled);
  setEnabledSafe(editCliLengthPenalty, enabled);
  setEnabledSafe(editCliPatience, enabled);
  setEnabledSafe(editCliDurationReward, enabled);
  setEnabledSafe(editCliChunkDuration, enabled);
  setEnabledSafe(editCliOverlapDuration, enabled);
  setEnabledSafe(editCliMaxWords, enabled);
  setEnabledSafe(editCliSilenceGap, enabled);
  setEnabledSafe(editCliMaxDuration, enabled);
  setEnabledSafe(checkCliLocalAttn, enabled);
  setEnabledSafe(editCliLocalAttnCtx, enabled);

  try {
    if (w && (w instanceof Window)) {
      w.text = processBusy ? ("🦊 Foxtitles v" + scriptVer + " - Working...") : ("🦊 Foxtitles v" + scriptVer);
    }
  } catch (e1) {}
  try { app.setSDKEventMessage("Foxtitles: " + status); } catch (e2) {}

  refreshUiNow();
}

function runProcessWithBusy() {
  if (processBusy) {
    appendDebugLog("Process ignored: already running.");
    return false;
  }
  var ok = false;
  setProcessBusyState(true, "Preparing...");
  try {
    ok = !!processAndInsert();
    return ok;
  } finally {
    setProcessBusyState(false, ok ? "Done" : "Error (see log)");
  }
}

function collapseControl(ctrl) {
  if (!ctrl) return;
  try {
    if (!ctrl.__foxtitlesLayout) {
      ctrl.__foxtitlesLayout = {
        max: ctrl.maximumSize,
        min: ctrl.minimumSize,
        pref: ctrl.preferredSize,
        size: ctrl.size
      };
    }
  } catch (e00) {}
  try { ctrl.visible = false; } catch (e0) {}
  try { ctrl.maximumSize = [0, 0]; } catch (e1) {}
  try { ctrl.minimumSize = [0, 0]; } catch (e2) {}
  try { ctrl.preferredSize = [0, 0]; } catch (e3) {}
  try { ctrl.size = [0, 0]; } catch (e4) {}
}

function setControlVisible(ctrl, show) {
  if (!ctrl) return;
  if (show) {
    try { ctrl.visible = true; } catch (e0) {}
    try {
      if (ctrl.__foxtitlesLayout) {
        ctrl.maximumSize = ctrl.__foxtitlesLayout.max;
        ctrl.minimumSize = ctrl.__foxtitlesLayout.min;
        ctrl.preferredSize = ctrl.__foxtitlesLayout.pref;
        ctrl.size = ctrl.__foxtitlesLayout.size;
      } else {
        ctrl.maximumSize = [10000, 10000];
        ctrl.minimumSize = [0, 0];
      }
    } catch (e1) {}
  } else {
    collapseControl(ctrl);
  }
}

function readSettings() {
  if (app.settings.haveSetting(SettingsSectionName, "LauncherPath")) {
    launcherPath = app.settings.getSetting(SettingsSectionName, "LauncherPath");
  } else {
    launcherPath = "";
  }
  if (app.settings.haveSetting(SettingsSectionName, "ManualSourcePath")) {
    manualSourcePath = app.settings.getSetting(SettingsSectionName, "ManualSourcePath");
  } else {
    manualSourcePath = "";
  }
  if (app.settings.haveSetting(SettingsSectionName, "CloseAfterProcess")) {
    closeAfterProcess = (app.settings.getSetting(SettingsSectionName, "CloseAfterProcess") == "true");
  } else {
    closeAfterProcess = false;
  }
  if (app.settings.haveSetting(SettingsSectionName, "Align")) {
    dropAlign.selection = app.settings.getSetting(SettingsSectionName, "Align");
  }
  else {
    dropAlign.selection = 2;
  }

  if (app.settings.haveSetting(SettingsSectionName, "Rounding")) {
    dropRounding.selection = app.settings.getSetting(SettingsSectionName, "Rounding");
  }
  else {
    dropRounding.selection = 1;
  }

  if (app.settings.haveSetting(SettingsSectionName, "StyleLayerIndex")) {
    var savedStyleIndex = parseInt(app.settings.getSetting(SettingsSectionName, "StyleLayerIndex"), 10);
    dropStyle.selection = (savedStyleIndex >= 0 && savedStyleIndex < dropStyle.items.length) ? savedStyleIndex : 0;
  } else {
    dropStyle.selection = 0;
  }

  if (app.settings.haveSetting(SettingsSectionName, "Extend")) {
    dropExtend.selection = app.settings.getSetting(SettingsSectionName, "Extend");
  }
  else {
    dropExtend.selection = 0;
  }

  if (app.settings.haveSetting(SettingsSectionName, "ExtendWarn")) {
    if (app.settings.getSetting(SettingsSectionName, "ExtendWarn") == "false") {
      checkWarnExtend.value = false;
    }
    else {
      checkWarnExtend.value = true;
    }
  }
  else {
    checkWarnExtend.value = false;
  }

  if (app.settings.haveSetting(SettingsSectionName, "LayerMode")) {
    layerMode = parseInt(app.settings.getSetting(SettingsSectionName, "LayerMode"), 10);
    if (isNaN(layerMode) || (layerMode !== 0 && layerMode !== 1)) {
      layerMode = 0;
    }
  }
  else {
    layerMode = 0;
  }

  if (app.settings.haveSetting(SettingsSectionName, "PreserveTemplateKeyframes")) {
    if (app.settings.getSetting(SettingsSectionName, "PreserveTemplateKeyframes") == "true") {
      checkPreserveTemplateKeyframes.value = true;
    }
    else {
      checkPreserveTemplateKeyframes.value = false;
    }
  }
  else {
    checkPreserveTemplateKeyframes.value = true;
  }

  if (app.settings.haveSetting(SettingsSectionName, "FitMode")) {
    fitMode = parseInt(app.settings.getSetting(SettingsSectionName, "FitMode"), 10);
    if (isNaN(fitMode) || fitMode < 0 || fitMode > 2) {
      fitMode = 1;
    }
  } else {
    fitMode = 1;
  }

  if (app.settings.haveSetting(SettingsSectionName, "SourceLayerIndex")) {
    var savedSourceIndex = parseInt(app.settings.getSetting(SettingsSectionName, "SourceLayerIndex"), 10);
    dropSource.selection = (savedSourceIndex >= 0 && savedSourceIndex < dropSource.items.length) ? savedSourceIndex : 0;
  } else {
    dropSource.selection = 0;
  }

  checkCloseAfter.value = closeAfterProcess;
  // Sync simplified UI.
  try { dropInsertSimple.selection = layerMode; } catch (e0) {}
  try { dropFitSimple.selection = fitMode; } catch (e1) {}
  // Keep legacy controls in sync (hidden in simplified UI).
  try { dropLayerMode.selection = layerMode; } catch (e2) {}
  try { dropFit.selection = fitMode; } catch (e3) {}

  // Advanced CLI config.
  editCliModel.text = app.settings.haveSetting(SettingsSectionName, "CliModel")
    ? app.settings.getSetting(SettingsSectionName, "CliModel")
    : cliModelDefault;
  checkCliFp32.value = (app.settings.haveSetting(SettingsSectionName, "CliFp32") && app.settings.getSetting(SettingsSectionName, "CliFp32") == "true");
  var savedDecoding = app.settings.haveSetting(SettingsSectionName, "CliDecoding")
    ? parseInt(app.settings.getSetting(SettingsSectionName, "CliDecoding"), 10)
    : 0;
  dropCliDecoding.selection = (savedDecoding === 0 || savedDecoding === 1) ? savedDecoding : 0; // Beam
  editCliBeamSize.text = app.settings.haveSetting(SettingsSectionName, "CliBeamSize") ? app.settings.getSetting(SettingsSectionName, "CliBeamSize") : "5";
  editCliLengthPenalty.text = app.settings.haveSetting(SettingsSectionName, "CliLengthPenalty") ? app.settings.getSetting(SettingsSectionName, "CliLengthPenalty") : "0.013";
  editCliPatience.text = app.settings.haveSetting(SettingsSectionName, "CliPatience") ? app.settings.getSetting(SettingsSectionName, "CliPatience") : "3.5";
  editCliDurationReward.text = app.settings.haveSetting(SettingsSectionName, "CliDurationReward") ? app.settings.getSetting(SettingsSectionName, "CliDurationReward") : "0.67";
  editCliChunkDuration.text = app.settings.haveSetting(SettingsSectionName, "CliChunkDuration") ? app.settings.getSetting(SettingsSectionName, "CliChunkDuration") : "120";
  editCliOverlapDuration.text = app.settings.haveSetting(SettingsSectionName, "CliOverlapDuration") ? app.settings.getSetting(SettingsSectionName, "CliOverlapDuration") : "15";
  editCliMaxWords.text = app.settings.haveSetting(SettingsSectionName, "CliMaxWords") ? app.settings.getSetting(SettingsSectionName, "CliMaxWords") : "";
  editCliSilenceGap.text = app.settings.haveSetting(SettingsSectionName, "CliSilenceGap") ? app.settings.getSetting(SettingsSectionName, "CliSilenceGap") : "";
  editCliMaxDuration.text = app.settings.haveSetting(SettingsSectionName, "CliMaxDuration") ? app.settings.getSetting(SettingsSectionName, "CliMaxDuration") : "";
  checkCliLocalAttn.value = (app.settings.haveSetting(SettingsSectionName, "CliLocalAttn") && app.settings.getSetting(SettingsSectionName, "CliLocalAttn") == "true");
  editCliLocalAttnCtx.text = app.settings.haveSetting(SettingsSectionName, "CliLocalAttnCtx") ? app.settings.getSetting(SettingsSectionName, "CliLocalAttnCtx") : "256";
}

function saveSettings() {
  app.settings.saveSetting(SettingsSectionName, "LauncherPath", launcherPath);
  app.settings.saveSetting(SettingsSectionName, "ManualSourcePath", manualSourcePath);
  app.settings.saveSetting(SettingsSectionName, "CloseAfterProcess", closeAfterProcess);
  app.settings.saveSetting(SettingsSectionName, "Align", dropAlign.selection.index);
  app.settings.saveSetting(SettingsSectionName, "Rounding", dropRounding.selection.index);
  app.settings.saveSetting(SettingsSectionName, "StyleLayerIndex", dropStyle.selection.index);
  app.settings.saveSetting(SettingsSectionName, "Extend", dropExtend.selection.index);
  app.settings.saveSetting(SettingsSectionName, "ExtendWarn", checkWarnExtend.value);
  app.settings.saveSetting(SettingsSectionName, "LayerMode", layerMode);
  app.settings.saveSetting(SettingsSectionName, "PreserveTemplateKeyframes", checkPreserveTemplateKeyframes.value);
  app.settings.saveSetting(SettingsSectionName, "FitMode", fitMode);
  app.settings.saveSetting(SettingsSectionName, "SourceLayerIndex", dropSource.selection.index);

  // Advanced CLI config.
  app.settings.saveSetting(SettingsSectionName, "CliModel", editCliModel.text);
  app.settings.saveSetting(SettingsSectionName, "CliFp32", checkCliFp32.value);
  app.settings.saveSetting(SettingsSectionName, "CliDecoding", dropCliDecoding.selection.index);
  app.settings.saveSetting(SettingsSectionName, "CliBeamSize", editCliBeamSize.text);
  app.settings.saveSetting(SettingsSectionName, "CliLengthPenalty", editCliLengthPenalty.text);
  app.settings.saveSetting(SettingsSectionName, "CliPatience", editCliPatience.text);
  app.settings.saveSetting(SettingsSectionName, "CliDurationReward", editCliDurationReward.text);
  app.settings.saveSetting(SettingsSectionName, "CliChunkDuration", editCliChunkDuration.text);
  app.settings.saveSetting(SettingsSectionName, "CliOverlapDuration", editCliOverlapDuration.text);
  app.settings.saveSetting(SettingsSectionName, "CliMaxWords", editCliMaxWords.text);
  app.settings.saveSetting(SettingsSectionName, "CliSilenceGap", editCliSilenceGap.text);
  app.settings.saveSetting(SettingsSectionName, "CliMaxDuration", editCliMaxDuration.text);
  app.settings.saveSetting(SettingsSectionName, "CliLocalAttn", checkCliLocalAttn.value);
  app.settings.saveSetting(SettingsSectionName, "CliLocalAttnCtx", editCliLocalAttnCtx.text);
}

function autoDetectLauncherPath() {
  if (launcherPath && File(launcherPath).exists) {
    // If user previously configured Subtitler.app, automatically migrate to Foxtitles.app when present.
    try {
      if (String(launcherPath).toLowerCase().match(/subtitler\.app$/)) {
        var preferred = Folder("~").fsName + "/Applications/Foxtitles.app";
        if (File(preferred).exists) {
          launcherPath = preferred;
          saveSettings();
        }
      }
    } catch (e0) {}
    return;
  }

  var candidates = [];
  // Prefer the new app name, but keep older name for back-compat.
  try { candidates.push("/Applications/Foxtitles.app"); } catch (e0) {}
  try { candidates.push(Folder("~").fsName + "/Applications/Foxtitles.app"); } catch (e1) {}
  try { candidates.push(Folder.myDocuments.fsName + "/Foxtitles.app"); } catch (e2) {}
  try { candidates.push("/Applications/Subtitler.app"); } catch (e3) {}
  try { candidates.push(Folder("~").fsName + "/Applications/Subtitler.app"); } catch (e4) {}
  try { candidates.push(Folder.myDocuments.fsName + "/Subtitler.app"); } catch (e5) {}
  try {
    var scriptFile = new File($.fileName);
    candidates.push(scriptFile.parent.fsName + "/Foxtitles.app");
    candidates.push(scriptFile.parent.parent.fsName + "/Foxtitles.app");
    candidates.push(scriptFile.parent.fsName + "/Subtitler.app");
    candidates.push(scriptFile.parent.parent.fsName + "/Subtitler.app");
  } catch (e6) {}

  for (var i = 0; i < candidates.length; i++) {
    var p = candidates[i];
    try {
      if (p && File(p).exists) {
        launcherPath = p;
        saveSettings();
        return;
      }
    } catch (e4) {}
  }
}

var w = (this instanceof Panel) ? this : new Window('palette {text: "🦊 Foxtitles v' + scriptVer + '", alignChildren: "fill"}');
  w.orientation = "column";
  w.alignChildren = ["fill", "top"];
  w.spacing = 8;
  w.margins = 10;
  w.grpBrand = w.add("group");
    w.grpBrand.orientation = "row";
    w.grpBrand.alignment = ["fill", "top"];
    w.grpBrand.add("statictext", undefined, "🦊 Foxtitles");
  w.grpProcess = w.add("panel", undefined, "Process");
    w.grpProcess.orientation = "column";
    w.grpProcess.alignment = ["fill", "top"];
    w.grpProcess.alignChildren = "fill";
    w.grpProcess.spacing = 8;
    w.grpProcess.margins = 10;
    w.grpProcessRowSource = w.grpProcess.add("group");
      w.grpProcessRowSource.orientation = "row";
      w.grpProcessRowSource.alignment = ["fill", "top"];
      w.grpProcessRowSource.alignChildren = ["left", "center"];
      w.grpProcessRowSource.add("statictext", undefined, "Source");
      var dropSource = w.grpProcessRowSource.add("dropdownlist", undefined, []);
      dropSource.alignment = ["fill", "center"];
      dropSource.helpTip = "Pick the audio/video source for transcription. Use a layer from the current comp, or choose a file from disk.";
      w.grpProcessRowSource.butSourceRefresh = w.grpProcessRowSource.add("button", undefined, "Refresh");
      w.grpProcessRowSource.butSourceRefresh.helpTip = "Re-scan the current comp and refresh the Source list.";
      w.grpProcessRowSource.butChooseFile = w.grpProcessRowSource.add("button", undefined, "Choose file...");
      w.grpProcessRowSource.butChooseFile.helpTip = "Use a file from disk instead of a comp layer (audio or video).";
      w.grpProcessRowSource.butClearFile = w.grpProcessRowSource.add("button", undefined, "Clear file");
      w.grpProcessRowSource.butClearFile.helpTip = "Clear the manually chosen file and go back to comp layers.";
    w.grpProcessRowOptions = w.grpProcess.add("group");
      w.grpProcessRowOptions.orientation = "row";
      w.grpProcessRowOptions.alignment = ["fill", "top"];
      w.grpProcessRowOptions.alignChildren = ["left", "center"];
      w.grpProcessRowOptions.add("statictext", undefined, "Insert");
      var dropInsertSimple = w.grpProcessRowOptions.add("dropdownlist", undefined, ["Single layer", "Separate layers"]);
      dropInsertSimple.helpTip = "How subtitles are created in the comp: one layer with keyframes, or one layer per subtitle line.";
      dropInsertSimple.selection = 0;
      w.grpProcessRowOptions.add("statictext", undefined, "Fit");
      var dropFitSimple = w.grpProcessRowOptions.add("dropdownlist", undefined, ["No fit", "Wrap + shrink", "One word per line"]);
      dropFitSimple.helpTip = "Try to fit text inside the comp: keep as-is, wrap+shrink, or break into one word per line.";
      dropFitSimple.selection = 1;
    w.grpProcessRowLauncher = w.grpProcess.add("group");
      w.grpProcessRowLauncher.orientation = "row";
      w.grpProcessRowLauncher.alignment = ["fill", "top"];
      w.grpProcessRowLauncher.alignChildren = ["left", "center"];
      w.grpProcessRowLauncher.add("statictext", undefined, "Foxtitles app");
      w.grpProcessRowLauncher.butChooseLauncher = w.grpProcessRowLauncher.add("button", undefined, "Choose Foxtitles.app...");
      w.grpProcessRowLauncher.butChooseLauncher.helpTip = "Pick Foxtitles.app (installed by INSTALL.command). Usually found at ~/Applications/Foxtitles.app.";
      w.grpProcessRowLauncher.info = w.grpProcessRowLauncher.add("statictext", undefined, "");
      w.grpProcessRowLauncher.info.alignment = ["fill", "center"];
      w.grpProcessRowLauncher.info.characters = 30;
    w.grpProcessRowRun = w.grpProcess.add("group");
      w.grpProcessRowRun.orientation = "row";
      w.grpProcessRowRun.alignment = ["fill", "top"];
      w.grpProcessRowRun.alignChildren = ["left", "center"];
      w.grpProcessRowRun.butProcess = w.grpProcessRowRun.add("button", undefined, "Process");
      w.grpProcessRowRun.butProcess.preferredSize = [220, 32];
      w.grpProcessRowRun.butProcess.helpTip = "One-click workflow: transcribe the chosen source and insert subtitles into the active comp. Safe to press multiple times.";
      var checkCloseAfter = w.grpProcessRowRun.add("checkbox", undefined, "Close after");
      checkCloseAfter.helpTip = "Close the Foxtitles window/panel after a successful Process run.";
      w.grpProcessRowRun.butAdvanced = w.grpProcessRowRun.add("button", undefined, "Advanced...");
      w.grpProcessRowRun.butAdvanced.helpTip = "Show/hide advanced CLI settings (beam, chunking, sentence split, etc.).";
      w.grpProcessRowRun.butLog = w.grpProcessRowRun.add("button", undefined, "Log");
      w.grpProcessRowRun.butLog.helpTip = "Show/hide debug log. Use Save log to export and share.";
      w.grpProcessRowRun.status = w.grpProcessRowRun.add("statictext", undefined, "Ready");
      w.grpProcessRowRun.status.characters = 22;
      w.grpProcessRowRun.status.helpTip = "Current Process state.";

    w.grpStyle = w.grpProcess.add("group");
      w.grpStyle.orientation = "row";
      w.grpStyle.alignment = ["fill", "top"];
      w.grpStyle.alignChildren = ["left", "center"];
      w.grpStyle.add("statictext", undefined, "Style source");
      var dropStyle = w.grpStyle.add("dropdownlist", undefined, []);
      dropStyle.alignment = ["fill", "center"];
      w.grpStyle.butRefresh = w.grpStyle.add("button", undefined, "Refresh");
      w.grpStyle.helpTip = "Text layer used as style/template for generated subtitles.";

    w.grpAdvanced = w.grpProcess.add("panel", undefined, "Advanced (CLI)");
      w.grpAdvanced.orientation = "column";
      w.grpAdvanced.alignment = ["fill", "top"];
      w.grpAdvanced.alignChildren = "fill";
      w.grpAdvanced.visible = false;
      w.grpAdvanced.spacing = 6;
      w.grpAdvanced.margins = 10;

      w.grpAdvModel = w.grpAdvanced.add("group");
        w.grpAdvModel.orientation = "row";
        w.grpAdvModel.add("statictext", undefined, "Model");
        var editCliModel = w.grpAdvModel.add("edittext", undefined, "");
        editCliModel.characters = 40;
        editCliModel.helpTip = "Optional model id. Leave blank for the default Parakeet model.";

      w.grpAdvDecoding = w.grpAdvanced.add("group");
        w.grpAdvDecoding.orientation = "row";
        var checkCliFp32 = w.grpAdvDecoding.add("checkbox", undefined, "FP32");
        checkCliFp32.helpTip = "More precise but slower. Leave off for speed.";
        w.grpAdvDecoding.add("statictext", undefined, "Decoding");
        var dropCliDecoding = w.grpAdvDecoding.add("dropdownlist", undefined, ["Beam (default)", "Greedy"]);
        dropCliDecoding.selection = 0;
        dropCliDecoding.helpTip = "Beam is higher quality (default). Greedy is faster.";

      w.grpAdvBeam = w.grpAdvanced.add("group");
        w.grpAdvBeam.orientation = "row";
        w.grpAdvBeam.add("statictext", undefined, "Beam size");
        var editCliBeamSize = w.grpAdvBeam.add("edittext", undefined, "5");
        editCliBeamSize.characters = 5;
        editCliBeamSize.helpTip = "Beam search width. Higher can improve quality but is slower.";
        w.grpAdvBeam.add("statictext", undefined, "Len pen");
        var editCliLengthPenalty = w.grpAdvBeam.add("edittext", undefined, "0.013");
        editCliLengthPenalty.characters = 6;
        editCliLengthPenalty.helpTip = "Length penalty for beam decoding.";
        w.grpAdvBeam.add("statictext", undefined, "Patience");
        var editCliPatience = w.grpAdvBeam.add("edittext", undefined, "3.5");
        editCliPatience.characters = 5;
        editCliPatience.helpTip = "Beam patience (how long to keep searching).";
        w.grpAdvBeam.add("statictext", undefined, "Dur reward");
        var editCliDurationReward = w.grpAdvBeam.add("edittext", undefined, "0.67");
        editCliDurationReward.characters = 5;
        editCliDurationReward.helpTip = "Duration reward for beam decoding.";

      w.grpAdvChunk = w.grpAdvanced.add("group");
        w.grpAdvChunk.orientation = "row";
        w.grpAdvChunk.add("statictext", undefined, "Chunk sec");
        var editCliChunkDuration = w.grpAdvChunk.add("edittext", undefined, "120");
        editCliChunkDuration.characters = 6;
        editCliChunkDuration.helpTip = "Split long files into chunks (seconds). Set 0 to disable chunking.";
        w.grpAdvChunk.add("statictext", undefined, "Overlap sec");
        var editCliOverlapDuration = w.grpAdvChunk.add("edittext", undefined, "15");
        editCliOverlapDuration.characters = 6;
        editCliOverlapDuration.helpTip = "Chunk overlap in seconds (helps continuity between chunks).";

      w.grpAdvSentence = w.grpAdvanced.add("group");
        w.grpAdvSentence.orientation = "row";
        w.grpAdvSentence.add("statictext", undefined, "Max words");
        var editCliMaxWords = w.grpAdvSentence.add("edittext", undefined, "");
        editCliMaxWords.characters = 5;
        editCliMaxWords.helpTip = "Sentence splitting: max words per line. Leave blank for default.";
        w.grpAdvSentence.add("statictext", undefined, "Silence gap");
        var editCliSilenceGap = w.grpAdvSentence.add("edittext", undefined, "");
        editCliSilenceGap.characters = 6;
        editCliSilenceGap.helpTip = "Sentence splitting: seconds of silence that trigger a new subtitle. Leave blank for default.";
        w.grpAdvSentence.add("statictext", undefined, "Max dur");
        var editCliMaxDuration = w.grpAdvSentence.add("edittext", undefined, "");
        editCliMaxDuration.characters = 6;
        editCliMaxDuration.helpTip = "Sentence splitting: max duration (seconds) per subtitle. Leave blank for default.";

      w.grpAdvAttn = w.grpAdvanced.add("group");
        w.grpAdvAttn.orientation = "row";
        var checkCliLocalAttn = w.grpAdvAttn.add("checkbox", undefined, "Local attention");
        checkCliLocalAttn.helpTip = "Uses less memory (can help on smaller GPUs) but can be slightly slower.";
        w.grpAdvAttn.add("statictext", undefined, "Ctx");
        var editCliLocalAttnCtx = w.grpAdvAttn.add("edittext", undefined, "256");
        editCliLocalAttnCtx.characters = 6;
        editCliLocalAttnCtx.helpTip = "Local attention context size. Bigger uses more memory.";

    w.grpLog = w.add("panel", undefined, "Debug log");
      w.grpLog.orientation = "column";
      w.grpLog.alignment = ["fill", "top"];
      w.grpLog.alignChildren = "fill";
      w.grpLog.spacing = 6;
      w.grpLog.margins = 10;
      w.grpLogControls = w.grpLog.add("group");
        w.grpLogControls.orientation = "row";
        w.grpLogControls.alignment = ["fill", "top"];
        w.grpLogControls.alignChildren = ["left", "center"];
        w.grpLogControls.butSave = w.grpLogControls.add("button", undefined, "Save log");
        w.grpLogControls.butSave.helpTip = "Save current debug log to a text file under Documents/Foxtitles/Logs.";
        w.grpLogControls.butClear = w.grpLogControls.add("button", undefined, "Clear");
        w.grpLogControls.butClear.helpTip = "Clear the current debug log in the panel.";
      var editDebugLog = w.grpLog.add("edittext", undefined, "", {multiline: true, scrolling: true});
      editDebugLog.preferredSize = [760, 180];
      editDebugLog.alignment = ["fill", "top"];

  w.grpLauncher = w.add("group");
    w.grpLauncher.orientation = "row";
    w.grpLauncher.butRun = w.grpLauncher.add("button", undefined, "Run Foxtitles");
    w.grpLauncher.butImport = w.grpLauncher.add("button", undefined, "Import Latest");
  w.grpWorkflow = w.add("group");
    w.grpWorkflow.orientation = "row";
    w.grpWorkflow.butGenerate = w.grpWorkflow.add("button", undefined, "Generate");
    w.grpWorkflow.butEdit = w.grpWorkflow.add("button", undefined, "Edit");
    w.grpWorkflow.butBuild = w.grpWorkflow.add("button", undefined, "Build");
    w.grpWorkflow.butStyle = w.grpWorkflow.add("button", undefined, "Apply Style");
  w.grpAlign = w.add("group");
    w.grpAlign.orientation = "column";
    w.grpAlign.add("statictext", undefined, "Alignment", {characters: 20, justify: "right"});
    var dropAlign = w.grpAlign.add("dropdownlist", undefined, ["Top", "Middle", "Bottom"]);
  w.sep1 = w.add("panel");
  w.grpRounding = w.add("group");
  w.grpRounding.orientation = "column";
    w.grpRounding.add('statictext {text: "Keyframe rounding"}');
    var dropRounding = w.grpRounding.add("dropdownlist", undefined, ["Round up", "Round down", "Round math", "No rounding"]);
  w.sep2 = w.add("panel");
  w.grpLayerMode = w.add("group");
  w.grpLayerMode.orientation = "column";
    w.grpLayerMode.add('statictext {text: "Layer mode"}');
    var dropLayerMode = w.grpLayerMode.add("dropdownlist", undefined, ["Single layer", "Separate layers"]);
  w.sep2a = w.add("panel");
  w.grpTemplateKeys = w.add("group");
  w.grpTemplateKeys.orientation = "column";
    var checkPreserveTemplateKeyframes = w.grpTemplateKeys.add("checkbox", undefined, "\u00A0Preserve template keyframes (separate layers)");
  w.sep2b = w.add("panel");
  w.grpExtend = w.add("group");
  w.grpExtend.orientation = "column";
    w.grpExtend.add('statictext {text: "Extend timeline"}');
    var dropExtend = w.grpExtend.add("dropdownlist", undefined, ["Don't extend", "Extend till last keyframe"]);
  w.sepFit = w.add("panel");
  w.grpFit = w.add("group");
  w.grpFit.orientation = "column";
    w.grpFit.add('statictext {text: "Fit text"}');
    var dropFit = w.grpFit.add("dropdownlist", undefined, ["No fit", "Wrap + shrink", "One word per line"]);
  w.sep3 = w.add("panel");
  w.grpWarnExtend = w.add("group");
  w.grpWarnExtend.orientation = "column";
    var checkWarnExtend = w.grpWarnExtend.add("checkbox", undefined, "\u00A0Warn if subs are longer");
  w.grpButtons = w.add("group");
    w.grpButtons.butGo = w.add("button", undefined, "Go!");

  refreshSourceDropdown();
  refreshStyleDropdown();
  readSettings();
  autoDetectLauncherPath();
  w.grpProcessRowLauncher.info.text = launcherPath ? File(launcherPath).displayName : "Not set";
  // Designers only: keep the UI minimal. Collapse legacy controls so they don't consume layout space.
  collapseControl(w.grpLauncher);
  collapseControl(w.grpWorkflow);
  collapseControl(w.grpAlign);
  collapseControl(w.sep1);
  collapseControl(w.grpRounding);
  collapseControl(w.sep2);
  collapseControl(w.grpLayerMode);
  collapseControl(w.sep2a);
  collapseControl(w.grpTemplateKeys);
  collapseControl(w.sep2b);
  collapseControl(w.grpExtend);
  collapseControl(w.sepFit);
  collapseControl(w.grpFit);
  collapseControl(w.sep3);
  collapseControl(w.grpWarnExtend);
  collapseControl(w.grpButtons);
  try { collapseControl(w.grpButtons.butGo); } catch (e0) {}
  // Start with advanced collapsed; it can be expanded on demand.
  setControlVisible(w.grpAdvanced, false);
  setDebugLogBox(editDebugLog);
  setControlVisible(w.grpLog, false);
  appendDebugLog("Foxtitles panel initialized.");
  appendDebugLog("Version: " + scriptVer + " | Build: " + SCRIPT_BUILD_MARKER);
  if (!fitMeasurementAvailable) {
    appendDebugLog("Measurement fitting is OFF (compatibility mode). Using heuristic fit.");
  }
  setProcessBusyState(false, "Ready");
  try {
    dropSource.minimumSize = [420, 24];
    w.grpProcessRowRun.butProcess.minimumSize = [240, 30];
    w.grpProcessRowLauncher.info.characters = 18;
    dropStyle.minimumSize = [220, 24];
  } catch (e1) {}
  if (w instanceof Window) {
      w.show();
  } else {
    w.layout.layout(true)
  }

w.grpButtons.butGo.onClick = function () { safeCall("Go", main); };
w.grpLauncher.butRun.onClick = function () { safeCall("Run Foxtitles", runSubtitler); };
w.grpLauncher.butImport.onClick = function () { safeCall("Import Latest", importLatest); };
w.grpWorkflow.butGenerate.onClick = function () { safeCall("Generate", generateFromSrt); };
w.grpWorkflow.butEdit.onClick = function () { safeCall("Edit", editSubtitlesDialog); };
w.grpWorkflow.butBuild.onClick = function () { safeCall("Build", buildFromCurrent); };
w.grpWorkflow.butStyle.onClick = function () { safeCall("Apply Style", applyStyleToCurrent); };
w.grpStyle.butRefresh.onClick = function () { safeCall("Refresh Style", refreshStyleDropdown); };
w.grpProcessRowSource.butSourceRefresh.onClick = function () { safeCall("Refresh Source", refreshSourceDropdown); };
w.grpProcessRowSource.butChooseFile.onClick = function () { safeCall("Choose Source File", chooseManualSourceFile); };
w.grpProcessRowSource.butClearFile.onClick = function () { safeCall("Clear Source File", clearManualSourceFile); };
w.grpProcessRowLauncher.butChooseLauncher.onClick = function () { safeCall("Choose Foxtitles.app", chooseLauncherPath); };
w.grpProcessRowRun.butProcess.onClick = function () { safeCall("Process", runProcessWithBusy); };
w.grpProcessRowRun.butAdvanced.onClick = function () {
  setControlVisible(w.grpAdvanced, !w.grpAdvanced.visible);
  if (w instanceof Window) {
    w.layout.layout(true);
  } else {
    w.layout.layout(true);
  }
};
w.grpProcessRowRun.butLog.onClick = function () {
  setControlVisible(w.grpLog, !w.grpLog.visible);
  if (w instanceof Window) {
    w.layout.layout(true);
  } else {
    w.layout.layout(true);
  }
};
w.grpLogControls.butClear.onClick = function () {
  clearDebugLog();
  appendDebugLog("Log cleared.");
};
w.grpLogControls.butSave.onClick = function () {
  var f = saveDebugLogToFile();
  if (f) {
    appendDebugLog("Log saved to: " + f.fsName);
    alert("Log saved:\n" + f.fsName);
  }
};

dropSource.onChange = function () { saveSettings(); };
checkCloseAfter.onClick = function () { closeAfterProcess = checkCloseAfter.value; saveSettings(); };
dropInsertSimple.onChange = function () {
  layerMode = dropInsertSimple.selection ? dropInsertSimple.selection.index : 0;
  try { dropLayerMode.selection = layerMode; } catch (e0) {}
  saveSettings();
};
dropFitSimple.onChange = function () {
  fitMode = dropFitSimple.selection ? dropFitSimple.selection.index : 1;
  try { dropFit.selection = fitMode; } catch (e1) {}
  saveSettings();
};
dropCliDecoding.onChange = function () { saveSettings(); };
checkCliFp32.onClick = function () { saveSettings(); };
checkCliLocalAttn.onClick = function () { saveSettings(); };
editCliModel.onChange = function () { saveSettings(); };
editCliBeamSize.onChange = function () { saveSettings(); };
editCliLengthPenalty.onChange = function () { saveSettings(); };
editCliPatience.onChange = function () { saveSettings(); };
editCliDurationReward.onChange = function () { saveSettings(); };
editCliChunkDuration.onChange = function () { saveSettings(); };
editCliOverlapDuration.onChange = function () { saveSettings(); };
editCliMaxWords.onChange = function () { saveSettings(); };
editCliSilenceGap.onChange = function () { saveSettings(); };
editCliMaxDuration.onChange = function () { saveSettings(); };
editCliLocalAttnCtx.onChange = function () { saveSettings(); };

checkWarnExtend.onClick = function () {
  warnIfSubsLonger = checkWarnExtend.value;
  saveSettings();
}
checkWarnExtend.onClick(); // force assign initial value

dropExtend.onChange = function () {
  extendOrNot = dropExtend.selection.index;
  saveSettings();
}
dropExtend.onChange(); // force assign initial value

dropAlign.onChange = function () {
  saveSettings();
}

dropStyle.onChange = function () {
  saveSettings();
}

dropLayerMode.onChange = function () {
  layerMode = dropLayerMode.selection.index;
  saveSettings();
}
dropLayerMode.onChange(); // force assign initial value

checkPreserveTemplateKeyframes.onClick = function () {
  preserveTemplateKeyframes = checkPreserveTemplateKeyframes.value;
  saveSettings();
}
checkPreserveTemplateKeyframes.onClick(); // force assign initial value

dropFit.onChange = function () {
  fitMode = dropFit.selection.index;
  saveSettings();
}
dropFit.onChange(); // force assign initial value

function main() {
  var selected = File.openDialog("Select SRT file", "SRT Subtitles:*.srt,All files:*.*");
  importFromFile(selected);
}

function importFromFile(fileObj) {
  if (fileObj == null) {
    return;
  }
  if (!parseSubtitlesFromFile(fileObj)) {
    return;
  }
  buildFromCurrent();
}

function generateFromSrt() {
  var selected = File.openDialog("Select SRT file", "SRT Subtitles:*.srt,All files:*.*");
  if (!selected) {
    return;
  }
  if (!parseSubtitlesFromFile(selected)) {
    return;
  }
  var comp = getActiveComp();
  if (!comp) {
    return;
  }
  var targetLayer = getTargetLayerForMarkers(comp);
  if (!targetLayer) {
    alert("Select a layer to receive markers.");
    return;
  }
  clearAllMarkers(targetLayer);
  addMarkersForSubtitles(targetLayer, allSubtitles);
}

function editSubtitlesDialog() {
  if (subsTotal === 0 || allSubtitles.length === 0) {
    alert("Generate from SRT first.");
    return;
  }

  var dlg = new Window("dialog", "Edit subtitles");
  dlg.alignChildren = "fill";
  dlg.orientation = "column";

  var list = dlg.add("listbox", undefined, [], {multiselect: false});
  list.preferredSize = [520, 240];

  var edit = dlg.add("edittext", undefined, "", {multiline: true, scrolling: true});
  edit.preferredSize = [520, 120];

  var buttons = dlg.add("group");
  buttons.orientation = "row";
  var butSave = buttons.add("button", undefined, "Save");
  var butClose = buttons.add("button", undefined, "Close");

  var currentIndex = -1;

  function refreshList() {
    list.removeAll();
    for (var i = 0; i < subsTotal; i++) {
      if (!allSubtitles[i][5]) {
        continue;
      }
      var preview = allSubtitles[i][3].split("\n")[0];
      if (preview.length > 40) {
        preview = preview.substr(0, 40) + "...";
      }
      var item = list.add("item", String(i + 1) + ": " + preview);
      item.subIndex = i;
    }
  }

  function persistEdit() {
    if (currentIndex < 0) {
      return;
    }
    allSubtitles[currentIndex][3] = edit.text;
  }

  list.onChange = function () {
    persistEdit();
    var idx = list.selection ? list.selection.subIndex : -1;
    if (idx >= 0) {
      currentIndex = idx;
      edit.text = allSubtitles[currentIndex][3];
    }
  };

  butSave.onClick = function () {
    persistEdit();
    refreshList();
  };

  butClose.onClick = function () {
    persistEdit();
    dlg.close();
  };

  refreshList();
  if (list.items.length > 0) {
    list.selection = 0;
    list.onChange();
  }

  dlg.show();
}

function buildFromCurrent() {
  if (subsTotal === 0 || allSubtitles.length === 0) {
    alert("Generate from SRT first.");
    return;
  }
  refreshStyleDropdown();
  var templateLayer = getStyleLayer();
  if (!templateLayer) {
    alert("Select a text layer to use as style source.");
    return;
  }
  buildFromSubtitles(templateLayer);
}

function applyStyleToCurrent() {
  if (subsTotal === 0 || allSubtitles.length === 0) {
    alert("Generate from SRT first.");
    return;
  }
  refreshStyleDropdown();
  var templateLayer = getStyleLayer();
  if (!templateLayer) {
    alert("Select a text layer to use as style source.");
    return;
  }
  buildFromSubtitles(templateLayer);
}

function chooseLauncherPath() {
  var chosen = File.openDialog("Select Foxtitles.app", "Applications:*.app,All files:*.*");
  if (chosen == null) {
    return;
  }
  launcherPath = chosen.fsName;
  saveSettings();
  try {
    w.grpProcessRowLauncher.info.text = File(launcherPath).displayName;
  } catch (e) {}
}

function chooseManualSourceFile() {
  var chosen = File.openDialog("Select audio/video file");
  if (chosen == null) {
    return;
  }
  manualSourcePath = chosen.fsName;
  saveSettings();
  refreshSourceDropdown();
  // Select the "Manual file" entry if present.
  for (var i = 0; i < dropSource.items.length; i++) {
    if (dropSource.items[i].text.indexOf("Manual file:") === 0) {
      dropSource.selection = i;
      break;
    }
  }
  saveSettings();
}

function clearManualSourceFile() {
  manualSourcePath = "";
  saveSettings();
  refreshSourceDropdown();
  dropSource.selection = 0;
  saveSettings();
}

function getSelectedOrMappedSourceLayer() {
  var comp = getActiveComp();
  if (!comp) {
    return null;
  }
  var baseIndex = manualSourcePath ? 2 : 1; // [0]=Use selected, [1]=Manual file (optional)
  if (dropSource.selection && dropSource.selection.index >= baseIndex) {
    var idx = dropSource.selection.index - baseIndex;
    if (idx >= 0 && idx < sourceLayerMap.length) {
      return sourceLayerMap[idx];
    }
  }
  // Use selected layer.
  if (comp.selectedLayers.length > 0) {
    return comp.selectedLayers[0];
  }
  return null;
}

function getSourceFileAndOffset() {
  if (manualSourcePath) {
    var f = File(manualSourcePath);
    if (!f.exists) {
      alert("Manual source file not found:\n" + manualSourcePath);
      return null;
    }
    return { path: f.fsName, offset: 0 };
  }

  var layer = getSelectedOrMappedSourceLayer();
  if (!layer) {
    alert("Select a video/audio layer (or choose a file).");
    return null;
  }
  var filePath = getLayerFilePath(layer);
  if (!filePath) {
    alert("Selected layer has no source file.\nChoose a footage layer or pick a file from disk.");
    return null;
  }
  // Simple offset: place subtitles at the layer's inPoint.
  // This won't perfectly match time-remapped layers, but keeps designer UX simple.
  var offset = 0;
  try { offset = layer.inPoint; } catch (e0) { offset = 0; }
  return { path: filePath, offset: offset };
}

function resolveSubtitlerCliExec(runPath) {
  if (!runPath) return null;
  var lower = runPath.toLowerCase();
  if (lower.match(/\.app$/)) {
    // New app name: Foxtitles.app
    var p1 = runPath + "/Contents/MacOS/Foxtitles";
    if (File(p1).exists) {
      return p1;
    }
    // Back-compat: older Subtitler.app builds.
    var p2 = runPath + "/Contents/MacOS/Subtitler";
    if (File(p2).exists) {
      return p2;
    }
    // Fallback: sometimes the executable name matches the bundle display name.
    var alt = runPath + "/Contents/MacOS/" + File(runPath).displayName.replace(/\.app$/i, "");
    if (File(alt).exists) {
      return alt;
    }
    return null;
  }
  if (lower.match(/\.sh$/) || lower.match(/\.command$/)) {
    // Developer mode: allow pointing at a script, but it must support --cli args.
    return runPath;
  }
  return runPath;
}

function parseIntOrDefault(value, def) {
  var n = parseInt(String(value), 10);
  return (isNaN(n) ? def : n);
}

function parseFloatOrDefault(value, def) {
  var n = parseFloat(String(value));
  return (isNaN(n) ? def : n);
}

function nowEpochSeconds() {
  return (new Date().getTime() / 1000);
}

function parseCliJsonFromOutput(outputText) {
  var text = String(outputText || "");
  if (!text) return null;
  var lines = text.split(/\r?\n/);
  for (var i = lines.length - 1; i >= 0; i--) {
    var line = stripWhitespace(lines[i]);
    if (!line) continue;
    if (line.charAt(0) != "{") continue;
    try {
      if (typeof JSON !== "undefined" && JSON.parse) {
        return JSON.parse(line);
      }
      return eval("(" + line + ")");
    } catch (e0) {}
  }
  return null;
}

function fileMtimeEpochSeconds(fileObj) {
  try {
    var d = fileObj.modified;
    if (d && d.getTime) {
      return d.getTime() / 1000;
    }
  } catch (e0) {}
  return 0;
}

function resolveLatestSrtAfterCli(processStartEpoch) {
  var candidates = [];
  if (lastCliResult && lastCliResult.outputs && lastCliResult.outputs.srt) {
    candidates.push(File(lastCliResult.outputs.srt));
  }
  var handoffSrt = readLatestSrtFromHandoff();
  if (handoffSrt) {
    var already = false;
    for (var i = 0; i < candidates.length; i++) {
      try {
        if (candidates[i].fsName == handoffSrt.fsName) {
          already = true;
          break;
        }
      } catch (e0) {}
    }
    if (!already) {
      candidates.push(handoffSrt);
    }
  }

  var freshest = null;
  var freshestMtime = -1;
  for (var c = 0; c < candidates.length; c++) {
    var f = candidates[c];
    if (!f || !f.exists) continue;
    var mt = fileMtimeEpochSeconds(f);
    appendDebugLog("SRT candidate: " + f.fsName + " | mtime=" + mt);
    if (mt > freshestMtime) {
      freshest = f;
      freshestMtime = mt;
    }
  }
  if (!freshest) {
    return null;
  }

  // Freshness gate: avoid stale handoff/SRT from previous runs.
  // Allow small clock granularity slack.
  if (freshestMtime > 0 && freshestMtime + 1 < processStartEpoch) {
    appendDebugLog("SRT rejected as stale for current run (mtime=" + freshestMtime + ", processStart=" + processStartEpoch + ").");
    return null;
  }
  return freshest;
}

function buildCliArgsFromUI() {
  var args = "";

  var model = String(editCliModel.text || "").replace(/^\s+|\s+$/g, "");
  if (model) {
    args += " --model " + shQuote(model);
  }
  if (checkCliFp32.value) {
    args += " --fp32";
  }

  var decoding = (dropCliDecoding.selection && dropCliDecoding.selection.index === 1) ? "greedy" : "beam";
  args += " --decoding " + decoding;

  // Beam params (safe to pass even if greedy; Python will use them only for beam).
  args += " --beam-size " + parseIntOrDefault(editCliBeamSize.text, 5);
  args += " --length-penalty " + parseFloatOrDefault(editCliLengthPenalty.text, 0.013);
  args += " --patience " + parseFloatOrDefault(editCliPatience.text, 3.5);
  args += " --duration-reward " + parseFloatOrDefault(editCliDurationReward.text, 0.67);

  args += " --chunk-duration " + parseFloatOrDefault(editCliChunkDuration.text, 120);
  args += " --overlap-duration " + parseFloatOrDefault(editCliOverlapDuration.text, 15);

  var maxWords = parseIntOrDefault(editCliMaxWords.text, 0);
  if (maxWords > 0) {
    args += " --max-words " + maxWords;
  }
  var silenceGapText = String(editCliSilenceGap.text || "").replace(/^\s+|\s+$/g, "");
  if (silenceGapText !== "") {
    args += " --silence-gap " + parseFloatOrDefault(silenceGapText, -1);
  }
  var maxDurText = String(editCliMaxDuration.text || "").replace(/^\s+|\s+$/g, "");
  if (maxDurText !== "") {
    args += " --max-duration " + parseFloatOrDefault(maxDurText, -1);
  }

  if (checkCliLocalAttn.value) {
    args += " --local-attn";
    args += " --local-attn-ctx " + parseIntOrDefault(editCliLocalAttnCtx.text, 256);
  }

  return args;
}

function runSubtitlerCli(inputPath, outputDir) {
  appendDebugLog("CLI requested.");
  lastCliResult = null;
  if (!launcherPath || !File(launcherPath).exists) {
    chooseLauncherPath();
  }
  if (!launcherPath || !File(launcherPath).exists) {
    appendDebugLog("CLI aborted: launcher is not set.");
    alert("Foxtitles.app is not set.");
    return false;
  }
  appendDebugLog("Launcher: " + launcherPath);

  var execPath = resolveSubtitlerCliExec(launcherPath);
  if (!execPath) {
    appendDebugLog("CLI aborted: executable not found in bundle.");
    alert("Could not find Foxtitles executable inside:\n" + launcherPath);
    return false;
  }
  appendDebugLog("Executable: " + execPath);

  var extraArgs = buildCliArgsFromUI();
  var cmd = "";
  if (execPath.toLowerCase().match(/\.sh$/) || execPath.toLowerCase().match(/\.command$/)) {
    cmd = "bash " + shQuote(execPath) + " --cli --input " + shQuote(inputPath) + " --output-dir " + shQuote(outputDir) + " --output-format srt" + extraArgs;
  } else {
    cmd = shQuote(execPath) + " --cli --input " + shQuote(inputPath) + " --output-dir " + shQuote(outputDir) + " --output-format srt" + extraArgs;
  }

  appendDebugLog("CLI command: " + shortText(cmd, 2000));
  // Use bash -lc to keep quoting stable and inherit a reasonable PATH.
  var wrappedCmd = cmd + " ; printf \"\\n__FOXTITLES_EXIT_CODE__:%s\\n\" \"$?\"";
  var wrapper = "bash -lc " + shQuote(wrappedCmd);
  var output = "";
  var startedMs = new Date().getTime();
  try {
    output = system.callSystem(wrapper);
  } catch (e0) {
    appendDebugLog("CLI launch failed: " + describeError(e0));
    alert("Failed to launch Foxtitles CLI.\n" + normalizeLogValue(e0));
    return false;
  }
  var elapsedMs = new Date().getTime() - startedMs;
  appendDebugLog("CLI elapsed: " + elapsedMs + " ms");

  var exitCode = null;
  var marker = "__FOXTITLES_EXIT_CODE__:";
  var markerIndex = output.lastIndexOf(marker);
  if (markerIndex >= 0) {
    var codeText = stripWhitespace(output.substring(markerIndex + marker.length));
    var parsed = parseInt(codeText, 10);
    if (!isNaN(parsed)) {
      exitCode = parsed;
    }
    output = output.substring(0, markerIndex);
  }

  var trimmedOutput = stripWhitespace(output);
  if (trimmedOutput) {
    appendDebugLog("CLI output: " + shortText(trimmedOutput, 3000));
  }
  var parsedJson = parseCliJsonFromOutput(trimmedOutput);
  if (parsedJson && parsedJson.ok) {
    lastCliResult = parsedJson;
    try {
      if (parsedJson.outputs && parsedJson.outputs.srt) {
        appendDebugLog("CLI JSON SRT: " + parsedJson.outputs.srt);
      }
    } catch (eJson0) {}
  } else {
    appendDebugLog("CLI JSON not found in output.");
  }
  appendDebugLog("CLI exit code: " + (exitCode === null ? "unknown" : String(exitCode)));
  if (exitCode !== null && exitCode !== 0) {
    alert("Foxtitles CLI failed (exit code " + exitCode + ").\nOpen Log and share it.");
    return false;
  }
  return true;
}

function readLatestSrtFromHandoff() {
  var paths = [handoffPath, Folder.myDocuments.fsName + "/Subtitler/last_output.json"];
  var handoffFile = null;
  for (var pi = 0; pi < paths.length; pi++) {
    try {
      var candidate = File(paths[pi]);
      if (candidate.exists) {
        handoffFile = candidate;
        break;
      }
    } catch (e0) {}
  }
  if (!handoffFile) return null;
  if (!handoffFile.open("r")) {
    return null;
  }
  handoffFile.encoding = "UTF-8";
  var raw = handoffFile.read();
  handoffFile.close();
  var data = null;
  try {
    if (typeof JSON !== "undefined" && JSON.parse) {
      data = JSON.parse(raw);
    } else {
      data = eval("(" + raw + ")");
    }
  } catch (e) {
    return null;
  }
  if (!data || !data.processed || data.processed.length === 0) {
    return null;
  }
  var last = data.processed[data.processed.length - 1];
  if (!last.outputs || !last.outputs.srt) {
    return null;
  }
  var f = File(last.outputs.srt);
  if (!f.exists) {
    return null;
  }
  return f;
}

function applyTimeOffsetToSubtitles(offsetSeconds) {
  if (!offsetSeconds || offsetSeconds === 0) {
    return;
  }
  for (var i = 0; i < subsTotal; i++) {
    if (!allSubtitles[i][5]) continue;
    allSubtitles[i][1] += offsetSeconds;
    allSubtitles[i][2] += offsetSeconds;
  }
}

function ensureOutputDir() {
  var dirPath = Folder.myDocuments.fsName + "/Foxtitles/AE";
  var folder = Folder(dirPath);
  if (!folder.exists) {
    folder.create();
  }
  return folder.fsName;
}

function processAndInsert() {
  appendDebugLog("Process requested.");
  var processStartEpoch = nowEpochSeconds();
  setProcessStatus("Preparing...");
  var comp = getActiveComp();
  if (!comp) {
    appendDebugLog("Process aborted: no active comp.");
    setProcessStatus("No comp selected");
    return false;
  }
  appendDebugLog("Comp: " + comp.name + " (" + comp.width + "x" + comp.height + " @" + comp.frameRate + "fps)");
  refreshSourceDropdown();
  if (!isCompStartAtZero(comp)) {
    appendDebugLog("Warning: comp start time is not zero (" + comp.displayStartTime + ").");
    alert("Comp start time is not 0:00.\nSubtitles may be offset.\n(Recommendation: set comp start to 0.)");
  }

  refreshStyleDropdown();
  var templateLayer = getStyleLayer();
  if (!templateLayer) {
    appendDebugLog("Process aborted: no style layer available.");
    setProcessStatus("Select style layer");
    alert("Select a text layer to use as style source.");
    return false;
  }
  appendDebugLog("Style layer: " + templateLayer.name);
  appendDebugLog("Insert mode: " + (layerMode == 0 ? "single layer" : "separate layers") + " | Fit mode: " + fitMode);

  var src = getSourceFileAndOffset();
  if (!src) {
    appendDebugLog("Process aborted: source path not resolved.");
    setProcessStatus("Source not found");
    return false;
  }
  appendDebugLog("Source: " + src.path + " | Offset: " + src.offset + "s");

  var outDir = ensureOutputDir();
  appendDebugLog("Output dir: " + outDir);
  setProcessStatus("Transcribing...");
  if (!runSubtitlerCli(src.path, outDir)) {
    appendDebugLog("Process stopped: CLI step failed.");
    setProcessStatus("CLI failed");
    return false;
  }

  setProcessStatus("Loading transcript...");
  var latestSrt = resolveLatestSrtAfterCli(processStartEpoch);
  if (!latestSrt) {
    appendDebugLog("Process stopped: no fresh SRT found for this run.");
    setProcessStatus("No fresh SRT");
    alert("Transcription finished but no fresh SRT was found for this run.\nOpen Log and share it.");
    return false;
  }
  appendDebugLog("Latest SRT: " + latestSrt.fsName);

  if (!parseSubtitlesFromFile(latestSrt)) {
    appendDebugLog("Process stopped: failed parsing SRT.");
    setProcessStatus("SRT parse failed");
    return false;
  }
  appendDebugLog("Parsed subtitles: " + subsTotal);
  applyTimeOffsetToSubtitles(src.offset);
  if (src.offset) {
    appendDebugLog("Applied subtitle time offset: " + src.offset + "s");
  }

  setProcessStatus("Building subtitles...");
  var buildOk = buildFromSubtitles(templateLayer);
  if (buildOk) {
    appendDebugLog("Build completed.");
    setProcessStatus("Done");
  } else {
    appendDebugLog("Build ended with errors.");
    setProcessStatus("Build failed");
    return false;
  }

  if (closeAfterProcess && (w instanceof Window)) {
    appendDebugLog("Closing panel (Close after enabled).");
    try { w.close(); } catch (e0) {}
  }
  return true;
}

function runSubtitler() {
  var runPath = launcherPath;
  if (!runPath || !File(runPath).exists) {
    var chosen = File.openDialog("Select Foxtitles launcher (.app or run_gui.sh)");
    if (chosen == null) {
      return;
    }
    runPath = chosen.fsName;
    launcherPath = runPath;
    saveSettings();
  }

  var lower = runPath.toLowerCase();
  var command = "";
  if (lower.match(/\.app$/)) {
    command = "open \"" + runPath + "\"";
  } else if (lower.match(/\.sh$/)) {
    command = "bash \"" + runPath + "\"";
  } else {
    command = "\"" + runPath + "\"";
  }

  system.callSystem(command);
}

function importLatest() {
  var handoffFile = File(handoffPath);
  if (!handoffFile.exists) {
    alert("No handoff file found. Run Foxtitles first.");
    return;
  }
  if (!handoffFile.open("r")) {
    alert("Unable to open handoff file.", "Error", true);
    return;
  }
  handoffFile.encoding = "UTF-8";
  var raw = handoffFile.read();
  handoffFile.close();

  var data = null;
  try {
    if (typeof JSON !== "undefined" && JSON.parse) {
      data = JSON.parse(raw);
    } else {
      data = eval("(" + raw + ")");
    }
  } catch (err) {
    alert("Handoff file is invalid JSON.");
    return;
  }

  if (!data || !data.processed || data.processed.length === 0) {
    alert("Handoff has no processed files.");
    return;
  }

  var last = data.processed[data.processed.length - 1];
  if (!last.outputs || !last.outputs.srt) {
    alert("No SRT output found in handoff.");
    return;
  }

  var latestSrt = File(last.outputs.srt);
  if (!latestSrt.exists) {
    alert("SRT file not found: " + latestSrt.fsName);
    return;
  }

  importFromFile(latestSrt);
}

function parseSubtitlesFromFile(fileObj) {
  var i = 0;
  allSubtitles = [];
  subsTotal = 0;

  SRTFile = fileObj;
  appendDebugLog("Parsing subtitles from: " + SRTFile.fsName);
  if (!SRTFile.open("r")) {
    appendDebugLog("Parse failed: unable to open file.");
    alert("Unable to open file.", "Error", true);
    return false;
  }
  SRTFile.encoding = "UTF-8";
  SRTFileName = SRTFile.displayName;

  do {
    allSubtitles[subsTotal] = readNextSubFromFile(SRTFile);
    subsTotal++;
  } while ((allSubtitles[subsTotal - 1][5]) && !(allSubtitles[subsTotal - 1][6]));

  SRTFile.close();
  appendDebugLog("Parse complete: " + subsTotal + " subtitle entries.");
  return true;
}

function buildFromSubtitles(templateLayer) {
  var measureLayer = null;
  var success = false;
  app.beginUndoGroup(scriptName);
  try {
    appendDebugLog("Build start. Template layer: " + templateLayer.name);
    removeGeneratedLayers();

    fps = templateLayer.containingComp.frameRate;
    appendDebugLog("Build fps: " + fps);
    // Hidden measurement layer used for text fitting (keeps the build layers clean and fast).
    measureLayer = createMeasureLayer(templateLayer);
    appendDebugLog("Measurement layer created.");

    if (layerMode == 0) {
      appendDebugLog("Build mode: single layer.");
      newSubLayer = duplicateAndResetLayer(templateLayer, SRTFileName);
      addSubtitlesToLayer(allSubtitles, newSubLayer, templateLayer, measureLayer);
      newSubLayer.enabled = true;
      setLayerOutToLastTextKeyframe(newSubLayer);
      generatedLayers = [newSubLayer];
      if (warnIfSubsLonger && isLayerLongerThanComp(newSubLayer)) {
        alert("Subtitles are longer than comp!");
      }
      if (extendOrNot == 1) {
        setCompEnd(newSubLayer);
      }
    } else {
      appendDebugLog("Build mode: separate layers.");
      generatedLayers = createSeparateLayers(allSubtitles, templateLayer, measureLayer);
      templateLayer.enabled = false;
      templateLayer.selected = false;
    }
    appendDebugLog("Build generated layers: " + generatedLayers.length);
    success = true;
  } catch (err) {
    appendDebugLog("Build failed: " + describeError(err));
    alertError("Build", err);
  } finally {
    if (measureLayer) {
      try { measureLayer.remove(); } catch (e) {}
    }
    appendDebugLog("Build cleanup complete.");
    try { app.endUndoGroup(); } catch (e2) {}
  }
  return success;
}

function addMarkersForSubtitles(layer, subtitles) {
  var i = 0;
  for (i = 0; i < subsTotal; i++) {
    if (!subtitles[i][5]) continue;
    var inTime = subtitles[i][1];
    var outTime = subtitles[i][2];
    var duration = Math.max(0, outTime - inTime);
    addMarker(layer, inTime, subtitles[i][3], duration);
  }
}

function clearAllMarkers(layer) {
  var markerProp = layer.property("ADBE Marker");
  while (markerProp.numKeys > 0) {
    markerProp.removeKey(markerProp.numKeys);
  }
}

function getActiveComp(silent) {
  var comp = app.project.activeItem;
  if (!comp || !(comp instanceof CompItem)) {
    if (!silent) {
      alert("Select a composition.");
    }
    return null;
  }
  return comp;
}

function getTargetLayerForMarkers(comp) {
  if (comp.selectedLayers.length > 0) {
    return comp.selectedLayers[0];
  }
  if (comp.numLayers > 0) {
    return comp.layer(1);
  }
  return null;
}

function shQuote(str) {
  // Safe for /bin/sh and bash -lc. Single-quote and escape inner single quotes.
  return "'" + String(str).replace(/'/g, "'\\''") + "'";
}

function getLayerFilePath(layer) {
  try {
    if (!layer) return null;
    // Most common case: AVLayer.source is a FootageItem with a file.
    if (layer.source && layer.source.file && layer.source.file.exists) {
      return layer.source.file.fsName;
    }
  } catch (e0) {}
  try {
    // Some AE versions expose file on mainSource.
    if (layer.source && layer.source.mainSource && layer.source.mainSource.file && layer.source.mainSource.file.exists) {
      return layer.source.mainSource.file.fsName;
    }
  } catch (e1) {}
  return null;
}

function refreshStyleDropdown() {
  var prev = null;
  try {
    prev = (dropStyle.selection && dropStyle.selection.text) ? dropStyle.selection.text : null;
  } catch (e0) {
    prev = null;
  }
  styleLayerMap = [];
  dropStyle.removeAll();
  dropStyle.add("item", "Use selected layer");
  var comp = getActiveComp(true);
  if (!comp) {
    dropStyle.selection = 0;
    return;
  }
  for (var i = 1; i <= comp.numLayers; i++) {
    var layer = comp.layer(i);
    if (layer.property("ADBE Text Properties") != null) {
      try {
        if (layer.comment == GENERATED_COMMENT) {
          continue;
        }
      } catch (e0) {}
      styleLayerMap.push(layer);
      dropStyle.add("item", layer.name);
    }
  }
  if (prev) {
    for (var j = 0; j < dropStyle.items.length; j++) {
      if (dropStyle.items[j].text == prev) {
        dropStyle.selection = j;
        break;
      }
    }
  }
  if (!dropStyle.selection) {
    // Prefer the first available style layer so designers don't have to pre-select a layer.
    dropStyle.selection = (dropStyle.items.length > 1) ? 1 : 0;
  }
}

function refreshSourceDropdown() {
  var prev = null;
  try {
    prev = (dropSource.selection && dropSource.selection.text) ? dropSource.selection.text : null;
  } catch (e0) {
    prev = null;
  }

  sourceLayerMap = [];
  dropSource.removeAll();
  dropSource.add("item", "Use selected layer");
  if (manualSourcePath) {
    dropSource.add("item", "Manual file: " + File(manualSourcePath).displayName);
  }

  var comp = getActiveComp(true);
  if (!comp) {
    dropSource.selection = 0;
    return;
  }

  for (var i = 1; i <= comp.numLayers; i++) {
    var layer = comp.layer(i);
    // Only list AV layers with a backing file.
    var filePath = getLayerFilePath(layer);
    if (filePath) {
      sourceLayerMap.push(layer);
      dropSource.add("item", layer.name);
    }
  }

  if (prev) {
    for (var j = 0; j < dropSource.items.length; j++) {
      if (dropSource.items[j].text == prev) {
        dropSource.selection = j;
        break;
      }
    }
  }
  if (!dropSource.selection) {
    dropSource.selection = 0;
  }
}

function getStyleLayer() {
  var comp = getActiveComp();
  if (!comp) {
    return null;
  }
  if (dropStyle.selection && dropStyle.selection.index > 0) {
    var idx = dropStyle.selection.index - 1;
    var layer = styleLayerMap[idx];
    try {
      if (layer && layer.comment == GENERATED_COMMENT) {
        alert("Style source cannot be a generated subtitle layer.\nPick a dedicated template text layer.");
        return null;
      }
    } catch (e0) {}
    return layer;
  }
  // "Use selected layer": try selected TextLayer, otherwise auto-pick/create.
  try {
    if (comp.selectedLayers && comp.selectedLayers.length === 1 && (comp.selectedLayers[0] instanceof TextLayer)) {
      var sel = comp.selectedLayers[0];
      if (sel && sel.comment == GENERATED_COMMENT) {
        // Ignore generated.
      } else {
        return sel;
      }
    }
  } catch (e1) {}

  return findOrCreateStyleLayer(comp);
}

function findOrCreateStyleLayer(comp) {
  // Prefer common template names.
  var preferred = ["Subtitle Style", "Subtitles Style", "Foxtitles Style", "Style", "Template"];
  for (var p = 0; p < preferred.length; p++) {
    var name = preferred[p];
    for (var i = 1; i <= comp.numLayers; i++) {
      var layer = comp.layer(i);
      try {
        if (layer && (layer instanceof TextLayer) && layer.name == name && layer.comment != GENERATED_COMMENT) {
          return layer;
        }
      } catch (e0) {}
    }
  }

  // Otherwise: first non-generated TextLayer.
  for (var j = 1; j <= comp.numLayers; j++) {
    var l = comp.layer(j);
    try {
      if (l && (l instanceof TextLayer) && l.comment != GENERATED_COMMENT) {
        return l;
      }
    } catch (e2) {}
  }

  // Create a basic template TextLayer.
  try {
    var tl = comp.layers.addText("Subtitle Style");
    tl.moveToBeginning();
    tl.enabled = true;
    tl.selected = false;
    // Put it near the bottom-center by default.
    try {
      var pos = tl.property("ADBE Transform Group").property("ADBE Position");
      pos.setValue([comp.width / 2, comp.height * 0.82]);
    } catch (e3) {}
    try {
      var txt = tl.property("ADBE Text Properties").property("ADBE Text Document").value;
      txt.text = "Subtitle Style";
      txt.justification = ParagraphJustification.CENTER_JUSTIFY;
      txt.fontSize = 64;
      txt.applyFill = true;
      txt.fillColor = [1, 1, 1];
      txt.applyStroke = true;
      txt.strokeColor = [0, 0, 0];
      txt.strokeWidth = 8;
      tl.property("ADBE Text Properties").property("ADBE Text Document").setValue(txt);
    } catch (e4) {}
    return tl;
  } catch (e5) {}

  return null;
}

function removeGeneratedLayers() {
  // Also remove layers generated by older sessions (panel reload loses references).
  var comp = getActiveComp(true);
  if (comp) {
    removeGeneratedLayersByComment(comp);
  }
  for (var i = 0; i < generatedLayers.length; i++) {
    try {
      if (generatedLayers[i] && generatedLayers[i].remove) {
        generatedLayers[i].remove();
      }
    } catch (e) {}
  }
  generatedLayers = [];
}

function markGeneratedLayer(layer) {
  try { layer.comment = GENERATED_COMMENT; } catch (e) {}
}

function removeGeneratedLayersByComment(comp) {
  // Walk backwards since removing shifts indices.
  for (var i = comp.numLayers; i >= 1; i--) {
    var layer = comp.layer(i);
    try {
      if (layer && layer.comment == GENERATED_COMMENT) {
        layer.remove();
      }
    } catch (e) {}
  }
}

function createMeasureLayer(templateLayer) {
  var layer = templateLayer.duplicate();
  layer.name = "Foxtitles__MEASURE";
  try { layer.comment = ""; } catch (e0) {}
  layer.guideLayer = true;
  layer.enabled = true;
  try { layer.property("ADBE Transform Group").property("ADBE Opacity").setValue(0); } catch (e) {}
  layer.locked = false;
  try {
    var comp = layer.containingComp;
    layer.inPoint = comp.displayStartTime;
    layer.outPoint = comp.displayStartTime + comp.duration;
  } catch (e2) {}
  layer.moveToEnd();
  return layer;
}

function getLayerScaleFactors(layer) {
  var scale = [100, 100];
  try {
    scale = layer.property("ADBE Transform Group").property("ADBE Scale").value;
  } catch (e) {}
  return [scale[0] / 100, scale[1] / 100];
}

function measureTextRect(layer, time) {
  var rect = layer.sourceRectAtTime(time, false);
  var factors = getLayerScaleFactors(layer);
  return {
    width: rect.width * factors[0],
    height: rect.height * factors[1]
  };
}

function countLines(text) {
  if (!text) return 0;
  return String(text).split("\n").length;
}

function computeLineHeight(doc) {
  var fs = 0;
  try { fs = doc.fontSize; } catch (e) { fs = 40; }
  var autoLead = false;
  try { autoLead = doc.autoLeading; } catch (e2) { autoLead = true; }
  if (autoLead) {
    return fs * 1.2;
  }
  var lead = 0;
  try { lead = doc.leading; } catch (e3) { lead = 0; }
  return (lead && lead > 0) ? lead : (fs * 1.2);
}

function copyTextDocument(srcDoc) {
  // TextDocument cloning is inconsistent across AE versions; copy a safe subset of style fields.
  var d = new TextDocument(srcDoc.text);
  var props = [
    "font",
    "fontSize",
    "leading",
    "autoLeading",
    "tracking",
    "fillColor",
    "applyFill",
    "strokeColor",
    "strokeWidth",
    "applyStroke",
    "strokeOverFill",
    "justification",
    "baselineShift",
    "fauxBold",
    "fauxItalic",
    "allCaps",
    "smallCaps",
    "tsume"
  ];
  for (var i = 0; i < props.length; i++) {
    var p = props[i];
    try {
      if (srcDoc[p] !== undefined) {
        d[p] = srcDoc[p];
      }
    } catch (e) {}
  }
  return d;
}

function makeTextDocumentFromLike(docLike, fallbackDoc) {
  var text = "";
  try {
    if (docLike && docLike.text !== undefined) {
      text = String(docLike.text);
    } else if (fallbackDoc && fallbackDoc.text !== undefined) {
      text = String(fallbackDoc.text);
    }
  } catch (e0) {}
  var out = new TextDocument(text);
  var src = docLike || fallbackDoc;
  if (!src) {
    return out;
  }
  var props = [
    "font",
    "fontSize",
    "leading",
    "autoLeading",
    "tracking",
    "fillColor",
    "applyFill",
    "strokeColor",
    "strokeWidth",
    "applyStroke",
    "strokeOverFill",
    "justification",
    "baselineShift",
    "fauxBold",
    "fauxItalic",
    "allCaps",
    "smallCaps",
    "tsume"
  ];
  for (var i = 0; i < props.length; i++) {
    var p = props[i];
    try {
      if (src[p] !== undefined) {
        out[p] = src[p];
      }
    } catch (e2) {}
  }
  return out;
}

function setTextValueSafe(sourceTextProp, docLike) {
  var baseDoc = null;
  try { baseDoc = sourceTextProp.value; } catch (eBase) {}
  // Primary path: fresh TextDocument payload.
  try {
    sourceTextProp.setValue(makeTextDocumentFromLike(docLike, baseDoc));
    return;
  } catch (e0) {}
  // Fallback: minimal TextDocument with text only.
  var fallbackText = "";
  try { fallbackText = (docLike && docLike.text !== undefined) ? String(docLike.text) : ""; } catch (e1) {}
  var fallback = new TextDocument(fallbackText);
  try {
    if (docLike && docLike.fontSize !== undefined) {
      fallback.fontSize = docLike.fontSize;
    }
  } catch (e2) {}
  try {
    sourceTextProp.setValue(fallback);
  } catch (e3) {
    throw new Error("setTextValueSafe failed: " + e3.toString());
  }
}

function setTextValueAtTimeSafe(sourceTextProp, time, docLike) {
  var baseDoc = null;
  try { baseDoc = sourceTextProp.value; } catch (eBase) {}
  // Primary path: fresh TextDocument payload.
  try {
    sourceTextProp.setValueAtTime(time, makeTextDocumentFromLike(docLike, baseDoc));
    return;
  } catch (e0) {}
  // Fallback: minimal TextDocument with text only.
  var fallbackText = "";
  try { fallbackText = (docLike && docLike.text !== undefined) ? String(docLike.text) : ""; } catch (e1) {}
  var fallback = new TextDocument(fallbackText);
  try {
    if (docLike && docLike.fontSize !== undefined) {
      fallback.fontSize = docLike.fontSize;
    }
  } catch (e2) {}
  try {
    sourceTextProp.setValueAtTime(time, fallback);
  } catch (e3) {
    throw new Error("setTextValueAtTimeSafe failed at " + time + "s: " + e3.toString());
  }
}

function findKeyIndexAtTime(prop, time) {
  var target = fixAEMath(time);
  for (var i = 1; i <= prop.numKeys; i++) {
    if (fixAEMath(prop.keyTime(i)) == target) {
      return i;
    }
  }
  return 0;
}

function setOrReplaceTextKey(sourceTextProp, time, docLike) {
  // Some AE builds are unreliable with setValueAtKey for Source Text.
  // setValueAtTime updates existing keys when present and is more stable.
  setTextValueAtTimeSafe(sourceTextProp, time, docLike);
}

function normalizeSubtitleText(text) {
  // Keep it predictable for wrapping: collapse CRs, but keep explicit newlines as spaces.
  var t = String(text || "");
  t = t.replace(/\r/g, "");
  t = t.replace(/\n+/g, " ");
  t = stripWhitespace(t);
  return t;
}

function textToOneWordPerLine(text) {
  var t = normalizeSubtitleText(text);
  if (!t) return "";
  return t.split(/\s+/).join("\n");
}

function wrapTextToWidth(measureLayer, measureSourceText, baseDoc, time, text, maxWidth, maxLines) {
  var words = text ? text.split(/\s+/) : [];
  var lines = [];
  var current = "";
  for (var i = 0; i < words.length; i++) {
    var w = words[i];
    if (!w) continue;
    var candidate = (current === "") ? w : (current + " " + w);
    var candidateText = (lines.length > 0 ? (lines.join("\n") + "\n") : "") + candidate;
    var doc = copyTextDocument(baseDoc);
    doc.text = candidateText;
    setTextValueSafe(measureSourceText, doc);
    var rect = measureTextRect(measureLayer, time);
    if (rect.width <= maxWidth || current === "") {
      current = candidate;
    } else {
      // New line.
      lines.push(current);
      if (lines.length >= maxLines) {
        return { ok: false, text: "", numLines: lines.length + 1, rect: rect };
      }
      current = w;
    }
  }
  if (current !== "") {
    lines.push(current);
  }
  var out = lines.join("\n");
  return { ok: true, text: out, numLines: lines.length };
}

function wrapTextByCharBudget(text, maxChars, maxLines) {
  var words = text ? text.split(/\s+/) : [];
  var lines = [];
  var current = "";
  for (var i = 0; i < words.length; i++) {
    var w = words[i];
    if (!w) continue;
    var candidate = (current === "") ? w : (current + " " + w);
    if (candidate.length <= maxChars || current === "") {
      current = candidate;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        return { ok: false, text: "", numLines: lines.length + 1 };
      }
      current = w;
    }
  }
  if (current !== "") {
    lines.push(current);
  }
  return { ok: true, text: lines.join("\n"), numLines: lines.length };
}

function fitSubtitleTextHeuristic(baseDoc, text, baseFontSize, baseLeading, baseAutoLeading, maxWidth, maxHeight, alignFactor) {
  var maxLines = FIT_PREFERRED_MAX_LINES;
  while (maxLines <= FIT_HARD_MAX_LINES) {
    for (var fontSize = baseFontSize; fontSize >= FIT_MIN_FONT_SIZE; fontSize--) {
      var avgCharWidth = Math.max(4, fontSize * 0.52);
      var maxChars = Math.max(6, Math.floor(maxWidth / avgCharWidth));
      var wrapped = wrapTextByCharBudget(text, maxChars, maxLines);
      if (!wrapped.ok) {
        continue;
      }
      var candidate = {
        text: wrapped.text,
        fontSize: fontSize,
        autoLeading: baseAutoLeading,
        leading: (baseAutoLeading ? 0 : ((baseLeading && baseLeading > 0) ? (baseLeading * (fontSize / baseFontSize)) : 0))
      };
      var lineHeight = computeLineHeight(candidate);
      var estHeight = wrapped.numLines * lineHeight;
      if (estHeight <= maxHeight) {
        return {
          doc: candidate,
          numLines: wrapped.numLines,
          anchorY: Math.max(0, (wrapped.numLines - 1) * lineHeight * alignFactor),
          lineHeight: lineHeight
        };
      }
    }
    maxLines += 1;
  }

  var fallbackDoc = {
    text: text,
    fontSize: Math.max(FIT_MIN_FONT_SIZE, baseFontSize),
    autoLeading: baseAutoLeading,
    leading: (baseAutoLeading ? 0 : ((baseLeading && baseLeading > 0) ? baseLeading : 0))
  };
  var fallbackLH = computeLineHeight(fallbackDoc);
  var fallbackLines = countLines(fallbackDoc.text);
  return {
    doc: fallbackDoc,
    numLines: fallbackLines,
    anchorY: Math.max(0, (fallbackLines - 1) * fallbackLH * alignFactor),
    lineHeight: fallbackLH
  };
}

function fitSubtitleText(templateLayer, measureLayer, time, rawText) {
  var comp = templateLayer.containingComp;
  // Most subtitle style layers are static; measure at comp start to avoid in/out edge cases.
  var t = comp.displayStartTime;
  var maxWidth = Math.max(40, comp.width - (FIT_MARGIN_X * 2));
  var maxHeight = Math.max(40, comp.height - (FIT_MARGIN_Y * 2));

  var srcProp = templateLayer.property("ADBE Text Properties").property("ADBE Text Document");
  var baseDoc = srcProp.value;
  var baseFontSize = baseDoc.fontSize;
  var baseLeading = baseDoc.leading;
  var baseAutoLeading = baseDoc.autoLeading;
  var alignFactor = dropAlign.selection.index / 2;
  appendDebugLog("fit-text start: baseFontSize=" + baseFontSize + ", autoLeading=" + baseAutoLeading);

  var text = rawText;
  if (fitMode == 2) {
    text = textToOneWordPerLine(rawText);
  } else if (fitMode == 1) {
    text = normalizeSubtitleText(rawText);
  }

  if (fitMode == 0) {
    var doc0 = copyTextDocument(baseDoc);
    doc0.text = String(rawText || "");
    var lineHeight0 = computeLineHeight(doc0);
    return {
      doc: doc0,
      numLines: countLines(doc0.text),
      anchorY: Math.max(0, (countLines(doc0.text) - 1) * lineHeight0 * alignFactor),
      lineHeight: lineHeight0
    };
  }

  if (fitMeasurementAvailable) {
    try {
      var measureSourceText = measureLayer.property("ADBE Text Properties").property("ADBE Text Document");
      var maxLines = FIT_PREFERRED_MAX_LINES;
      var fontSize = baseFontSize;
      while (maxLines <= FIT_HARD_MAX_LINES) {
        fontSize = baseFontSize;
        while (fontSize >= FIT_MIN_FONT_SIZE) {
          var doc = copyTextDocument(baseDoc);
          doc.fontSize = fontSize;
          try {
            doc.autoLeading = baseAutoLeading;
          } catch (e0) {}
          if (!baseAutoLeading) {
            try {
              doc.leading = (baseLeading && baseLeading > 0) ? (baseLeading * (fontSize / baseFontSize)) : doc.leading;
            } catch (e1) {}
          }

          // Wrap to width (greedy), then validate width/height using AE's renderer.
          var wrapped = wrapTextToWidth(measureLayer, measureSourceText, doc, t, text, maxWidth, maxLines);
          if (!wrapped.ok) {
            fontSize -= 1;
            continue;
          }
          doc.text = wrapped.text;
          setTextValueSafe(measureSourceText, doc);
          var rect = measureTextRect(measureLayer, t);

          if (rect.width <= maxWidth && rect.height <= maxHeight) {
            var lineHeight = computeLineHeight(doc);
            return {
              doc: doc,
              numLines: wrapped.numLines,
              anchorY: Math.max(0, (wrapped.numLines - 1) * lineHeight * alignFactor),
              lineHeight: lineHeight
            };
          }

          fontSize -= 1;
        }
        maxLines += 1;
      }
    } catch (fitErr) {
      fitMeasurementAvailable = false;
      appendDebugLog("fit-text measurement disabled for this session after failure: " + describeError(fitErr));
    }
  }

  // Fallback path without measurement-layer writes (robust on AE versions that reject TextDocument writes).
  return fitSubtitleTextHeuristic(baseDoc, text, baseFontSize, baseLeading, baseAutoLeading, maxWidth, maxHeight, alignFactor);
}

/*
templateLayer (TextLayer) - reference Text Layer to be used as subtitle template
newName (String) - name for a new layer
Duplicates the template layer, hides it, and removes anchor and source text
keyframes from the new one.
*/
function duplicateAndResetLayer(templateLayer, newName) {
  var newLayer = templateLayer.duplicate();
  newLayer.moveToBeginning();
  templateLayer.enabled = false;
  templateLayer.selected = false;
  newLayer.name = newName;
  markGeneratedLayer(newLayer);
  removeAllKeyframesFromProperty(newLayer.property("ADBE Text Properties").property("ADBE Text Document"));
  removeAllKeyframesFromProperty(newLayer.property("ADBE Transform Group").property("ADBE Anchor Point"));
  addEmptyKeyframeAtStart(newLayer);
  newLayer.property("ADBE Transform Group").property("ADBE Anchor Point").addKey(0);
  newLayer.property("ADBE Transform Group").property("ADBE Anchor Point").setInterpolationTypeAtKey(1, KeyframeInterpolationType.HOLD);
  newLayer.property("ADBE Transform Group").property("ADBE Anchor Point").setValueAtKey(1, [0, 0]);
  return newLayer;
}

/*
time (Number) - time in seconds
fps (Number) - comp's framerate
Aligns keyframe time to exact frame. Prevent keyframes between frames.
Function is dynamically re-assigned depending on type of reounding selected.
*/
var roundToNearestFrame = function (){};

dropRounding.onChange = function () {
  switch (dropRounding.selection.index) {
    case 0:
      roundToNearestFrame = roundToNearestFrameUp;
    break;
    case 1:
      roundToNearestFrame = roundToNearestFrameDown;
    break;
    case 2:
      roundToNearestFrame = roundToNearestFrameMath;
    break;
    case 3:
      roundToNearestFrame = roundToNearestFrameNone;
    break;
    default:
      alert("Wrong rounding option!");
  }
  saveSettings();
}

dropRounding.onChange(); // force assign initial function
// TODO init all such functions in one block

function roundToNearestFrameMath(time, fps) {
  return (Math.round(time * fps) / fps);
}

function roundToNearestFrameUp(time, fps) {
  return (Math.ceil(time * fps) / fps);
}

function roundToNearestFrameDown(time, fps) {
  return (Math.floor(time * fps) / fps);
}

function roundToNearestFrameNone(time, fps) {
  return time;
}

/*
txtLayer (TextLayer)
Writes keyframe with no text at layer start. Otherwise some text might apppear
before the first keyframe.
*/
function addEmptyKeyframeAtStart(txtLayer) {
  var sourceText = txtLayer.property("ADBE Text Properties").property("ADBE Text Document");
  var doc = sourceText.value;
  try { doc.text = ""; } catch (e) {}
  sourceText.setValueAtTime(0, doc);
}

function appendValueAtTime(times, values, time, value) {
  var lastIndex = times.length - 1;
  if (lastIndex >= 0 && times[lastIndex] == time) {
    values[lastIndex] = value;
    return;
  }
  times.push(time);
  values.push(value);
}

/*
subtitles (array of subtitleSegment)
txtLayer (TextLayer)
leading (Number)

Adding keyframes one by one is slower with each new keyframe. Much faster
solution is to add all keyframes at once using setValuesAtTimes.
http://omino.com/pixelblog/2009/08/04/ae-scripting-notes/
*/
function addSubtitlesToLayer(subtitles, txtLayer, templateLayer, measureLayer) {
  var i = 0;
  var arrAnchorTimes = [0];
  var arrAnchor = [[0, 0]];
  var sourceText = txtLayer.property("ADBE Text Properties").property("ADBE Text Document");
  var anchorPoint = txtLayer.property("ADBE Transform Group").property("ADBE Anchor Point");
  var prevOUT = 0;
  var anchorValue = [0, 0];
  var stage = "";
  for (i = 0; i < subsTotal; i++) {
    if (!subtitles[i][5]) continue;
    try {
      stage = "round-times";
      var roundedIN = roundToNearestFrame(subtitles[i][1], fps);
      var roundedOUT = roundToNearestFrame(subtitles[i][2], fps);
      //check for timestamp overlaps
      if (roundedIN > roundedOUT) {
        var tmp = roundedOUT;
        roundedOUT = roundedIN;
        roundedIN = tmp;
        addMarker(txtLayer, roundedOUT, "WARNING: Subtitle ends before it starts. In and Out reversed.");
      }
      if (roundedIN < prevOUT) {
        roundedIN = prevOUT;
        addMarker(txtLayer, roundedIN, "WARNING: Overlap with previous subtitle fixed");
      }
      if (roundedOUT < roundedIN) {
        roundedOUT = roundedIN;
        addMarker(txtLayer, roundedOUT, "WARNING: Subtitle duration collapsed.");
      }

      stage = "fit-text";
      var fitted = fitSubtitleText(templateLayer, measureLayer, roundedIN, subtitles[i][3]);
      stage = "write-text-in";
      setOrReplaceTextKey(sourceText, roundedIN, fitted.doc);
      stage = "write-text-out";
      var emptyDoc = copyTextDocument(fitted.doc);
      emptyDoc.text = "";
      setOrReplaceTextKey(sourceText, roundedOUT, emptyDoc);

      stage = "anchor-cache";
      anchorValue = [0, fitted.anchorY];
      var lastAnchorIndex = arrAnchorTimes.length - 1;
      if (arrAnchorTimes[lastAnchorIndex] == roundedIN) {
        arrAnchor[lastAnchorIndex] = anchorValue;
      } else if (arrAnchor[lastAnchorIndex][1] != anchorValue[1]) {
        arrAnchorTimes.push(roundedIN);
        arrAnchor.push(anchorValue);
      }
      prevOUT = roundedOUT;
    } catch (eSub) {
      var preview = "";
      try { preview = shortText(subtitles[i][3], 120); } catch (ePrev) {}
      throw new Error("Subtitle #" + (i + 1) + " build failed at stage [" + stage + "] (in=" + subtitles[i][1] + ", out=" + subtitles[i][2] + ", text=\"" + preview + "\"): " + eSub.toString());
    }
  }
  // Text keys are written per subtitle (safer across AE versions).
  try {
    anchorPoint.setValuesAtTimes(arrAnchorTimes, arrAnchor);
  } catch (e1) {
    for (var a = 0; a < arrAnchorTimes.length; a++) {
      anchorPoint.setValueAtTime(arrAnchorTimes[a], arrAnchor[a]);
    }
  }
}

function addMarker(layer, time, text, duration) {
  var myMarker = new MarkerValue(text);
  if (duration !== undefined && duration !== null) {
    myMarker.duration = duration;
  }
  layer.property("ADBE Marker").setValueAtTime(time, myMarker);
}

/*
subtitles (array of subtitleSegment)
templateLayer (TextLayer) - template layer to use for creating new layers
leading (Number)

Creates a separate text layer for each subtitle segment.
*/
function createSeparateLayers(subtitles, templateLayer, measureLayer) {
  var i = 0;
  var newLayer = null;
  var roundedIN = 0;
  var roundedOUT = 0;
  var prevOUT = 0;
  var sourceText = null;
  var anchorPoint = null;
  var layerName = "";
  var longestLayerOut = 0;
  var created = [];
  var alignFactor = dropAlign.selection.index / 2;
  
  for (i = 0; i < subsTotal; i++) {
    if (!subtitles[i][5]) continue; // skip incomplete segments
    
    roundedIN = roundToNearestFrame(subtitles[i][1], fps);
    roundedOUT = roundToNearestFrame(subtitles[i][2], fps);
    
    // Check for timestamp overlaps
    if (roundedIN > roundedOUT) {
      var tmp = roundedOUT;
      roundedOUT = roundedIN;
      roundedIN = tmp;
    }
    if (roundedIN < prevOUT) {
      roundedIN = prevOUT;
    }
    if (roundedOUT < roundedIN) {
      roundedOUT = roundedIN;
    }
    
    // Create new layer for this subtitle
    newLayer = templateLayer.duplicate();
    newLayer.moveToBeginning();
    markGeneratedLayer(newLayer);
    if (!preserveTemplateKeyframes) {
      removeAllKeyframesFromProperty(newLayer.property("ADBE Text Properties").property("ADBE Text Document"));
      clearTransformKeyframes(newLayer);
    }
    
    // Name the layer with subtitle number and text preview
    var subNumber = String(i);
    // Get first line or first ~30 characters of subtitle text
    var textPreview = subtitles[i][3].split("\n")[0]; // Get first line
    if (textPreview.length > 30) {
      textPreview = textPreview.substr(0, 30);
    }
    layerName = subNumber + "_" + textPreview;
    newLayer.name = layerName;
    
    // Set layer in and out points
    newLayer.inPoint = roundedIN;
    newLayer.outPoint = roundedOUT;
    
    // Set the text content
    sourceText = newLayer.property("ADBE Text Properties").property("ADBE Text Document");
    var fitted = fitSubtitleText(templateLayer, measureLayer, roundedIN, subtitles[i][3]);
    setTextValueSafe(sourceText, fitted.doc);
    
    // Set anchor point based on number of lines
    anchorPoint = newLayer.property("ADBE Transform Group").property("ADBE Anchor Point");
    try {
      anchorPoint.setValue([0, fitted.anchorY]);
    } catch (e0) {}
    
    // Enable the layer
    newLayer.enabled = true;
    newLayer.selected = false;
    created.push(newLayer);
    
    // Track the longest layer for comp extension
    if (roundedOUT > longestLayerOut) {
      longestLayerOut = roundedOUT;
    }
    prevOUT = roundedOUT;
  }
  
  // Extend comp if needed
  if (extendOrNot == 1) {
    var comp = templateLayer.containingComp;
    if (comp.duration < longestLayerOut) {
      comp.duration = longestLayerOut - comp.workAreaStart;
    }
  }
  
  // Warn if subtitles are longer than comp
  if (warnIfSubsLonger) {
    var comp = templateLayer.containingComp;
    if (fixAEMath(longestLayerOut) > (fixAEMath(comp.workAreaStart + comp.workAreaDuration))) {
      alert("Subtitles are longer than comp!");
    }
  }
  return created;
}

/*
layer (Layer)
comp (CompItem)
Sets layer's IN point to comp's start time.
// TODO Is it needed at all?
// TODO Can comp be replaced with layer.containingComp?
*/
function setLayerInToCompStart(layer, comp) {
  layer.inPoint = comp.displayStartTime;
}

/*
txtLayer (TextLayer) - subtitle layer to use as duration reference
Extends comp, so it's at least as long as subtitles.
*/
function setCompEnd(txtLayer) {
  var comp = txtLayer.containingComp;
  var lastKeyIndex = txtLayer.property("ADBE Text Properties").property("ADBE Text Document").numKeys;
  if (lastKeyIndex != 0) {
    var lastKeyTime = txtLayer.property("ADBE Text Properties").property("ADBE Text Document").keyTime(lastKeyIndex);
    if (comp.duration < lastKeyTime) comp.duration = lastKeyTime - comp.workAreaStart;
    return true;
  } else {
    return false;
  }
}

/*
txtLayer (TextLayer) - subtitle layer
Aligns layer out to the last Source Text keyframe
*/
function setLayerOutToLastTextKeyframe(txtLayer) {
  var lastKeyIndex = txtLayer.property("ADBE Text Properties").property("ADBE Text Document").numKeys;
  if (lastKeyIndex != 0) {
    var lastKeyTime = txtLayer.property("ADBE Text Properties").property("ADBE Text Document").keyTime(lastKeyIndex);
    txtLayer.outPoint = lastKeyTime;
    return true;
  } else {
    return false;
  }
}

/*
comp (CompItem)
Checks if comp's start time is 0.
If it's not due to non-zero media start time, SRT won't be in sync. Unless it
matches media start time.
*/
function isCompStartAtZero(comp) {
  if (comp.displayStartTime == 0) {
    return true;
  } else {
    return false;
  }
}

/*
layer (layer)
comp (CompItem)
Checks if layer ends beyond comp's work area.
*/
function isLayerLongerThanComp(layer) {
  var comp = layer.containingComp;
  if (fixAEMath(layer.outPoint) > (fixAEMath(comp.workAreaStart + comp.workAreaDuration))) {
    return true;
  } else {
    return false;
  }
}

/*
SRTTimestamp (String)
Converts time stamps in SRT format - HH:MM:SS,mmm --> HH:MM:SS,mmm.
Returns [inTime, outTime] in seconds or null if conversion fails.
*/
function convertSRTTimestamp(SRTTimestamp) {
  var timeStamp = [];
  var inTime, outTime;
  SRTTimestamp = stripWhitespace(SRTTimestamp);
  if ((SRTTimestamp.length == 29) && (SRTTimestamp.substr(12, 5) == " --> ")) {
    inTime = SRTTimestamp.split(" --> ")[0];
    outTime = SRTTimestamp.split(" --> ")[1];
    timeStamp = [convertTimeCodeToSeconds(inTime), convertTimeCodeToSeconds(outTime)];
    if ((timeStamp[0] == null) || (timeStamp[1] == null)) {
      return null;
    } else {
      return timeStamp;
    }
  } else {
    alert("Incorrect timestamp.")
    return null;
  }
}

/*
timeCode (String)
Takes timecode in format HH:MM:SS,mmmm and converts to seconds.
Returns null if conversion fails.
*/
function convertTimeCodeToSeconds(timeCode) {
  var timeInSecs = null;
  try {
    if (timeCode.length != 12) throw "Invalid length.";
    var hours = parseInt(timeCode.substr(0, 2), 10);
    var minutes = parseInt(timeCode.substr(3, 2), 10);
    var seconds = parseInt(timeCode.substr(6, 2), 10);
    var msecs = parseInt(timeCode.substr(9, 3), 10);
    if (isNaN(hours) || isNaN(minutes) || isNaN(seconds) || isNaN(msecs)) {
      throw "Incorrect value.";
    }
    timeInSecs = hours * 60 * 60 + minutes * 60 + seconds + msecs / 1000;
  }
  catch(err) {
    alert("Incorrect timecode format.\n" + err, "convertTimeCodeToSeconds", true);
  }
  finally {
    return timeInSecs;
  }
}

function removeAllKeyframesFromProperty(property) {
  if (property.numKeys > 0) {
    for (var i = property.numKeys; i > 0; i--) {
      property.removeKey(i);
    }
  }
}

function clearPropertyKeyframes(property) {
  if (property == null) {
    return;
  }
  if (property.numKeys != undefined && property.numKeys > 0) {
    removeAllKeyframesFromProperty(property);
  }
  if (property.numProperties != undefined && property.numProperties > 0) {
    for (var i = 1; i <= property.numProperties; i++) {
      clearPropertyKeyframes(property.property(i));
    }
  }
}

function clearTransformKeyframes(layer) {
  var transform = layer.property("ADBE Transform Group");
  var propNames = [
    "ADBE Anchor Point",
    "ADBE Position",
    "ADBE Scale",
    "ADBE Rotate Z",
    "ADBE Rotate X",
    "ADBE Rotate Y",
    "ADBE Orientation",
    "ADBE Opacity"
  ];
  for (var i = 0; i < propNames.length; i++) {
    var prop = transform.property(propNames[i]);
    if (prop != null) {
      clearPropertyKeyframes(prop);
    }
  }
}

/*
activeSRTFile (File) - SRT file
Reads a subtitle segment from file.
Subtitle segment consists of subtitle ID, timestamp and text. Text can be in
multiple lines. Empty line denotes end of subtitle.
Returns an array consisting of [subID, InTime, OutTime, subtitleText,
numberOfLines, completeSegment, reachedEOF]
*/
function readNextSubFromFile(activeSRTFile) {
  var buffer = "";
  var subID = 0;
  var SRTTimestamp = "";
  var subtitleText = "";
  var currentSubtitle = [];
  var numPattern = /^\d+$/;
  var timeStampPattern = /^[\d:,\ ->]+$/;
  var completeSegment = false;
  var reachedEOF = false;
  var step = 0; // 0 - subID; 1 - timestamp; 2 - subtitletext; 3 - end of sub
  var numberOfLines = 0;

  while (!(activeSRTFile.eof) && (step != 3)) {
    buffer = activeSRTFile.readln();
    switch (step) {
      case 0: // look for subID
      if (stripWhitespace(buffer) == "") break;
      if (numPattern.test(buffer)) {
        subID = buffer;
        step = 1;
      } else {
        alert("Next subID not found!");
        step = 99;
      }
      break;

      case 1: // look for timestamp
      if (timeStampPattern.test(buffer)) {
        SRTTimestamp = buffer;
        step = 2;
      } else {
        alert("Incorrect time stamp!");
        step = 98;
      }
      break;

      case 2: // read subtitle text
      if (stripWhitespace(buffer) == "") {
        step = 3;
        if (subtitleText != "") completeSegment = true;
      } else {
        subtitleText += (subtitleText == "") ? buffer : "\n" + buffer;
        numberOfLines++;
      }
      break;
    }
  }
  reachedEOF = activeSRTFile.eof;
  if (step == 2 && subtitleText != "") {
    completeSegment = true;
  }
  var timestamp = convertSRTTimestamp(SRTTimestamp);
  if (timestamp == null) {
    return [subID, 0, 0, subtitleText, numberOfLines, false, reachedEOF];
  }
  currentSubtitle = [subID, timestamp[0], timestamp[1], subtitleText, numberOfLines, completeSegment, reachedEOF];
  return currentSubtitle;
}

function checkIfTextLayerIsSelected() {
  if (app.project == null || app.project.activeItem == null || !(app.project.activeItem instanceof CompItem)) {
    alert("Please select a composition and a text layer", "Error", true);
    return false;
  }
  var selectedLayers = app.project.activeItem.selectedLayers;
  if (selectedLayers.length < 1) {
    alert("Please select a text layer", "Error", true);
    return false;
  } else if (selectedLayers.length > 1) {
    alert("Multiple layers selected. Select a single text layer.", "Error", true);
    return false;
  }
  if (selectedLayers[0] instanceof TextLayer) {
    return selectedLayers[0];
  } else {
    alert("Please select a text layer", "Error", true);
    return false;
  }
}

/*
str (String)
Removes any whitespace from the start and end of the string. Including empty
lines and new line symbol.
https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/trim
*/

function stripWhitespace(str) {
  return str.replace(/^[\s\uFEFF\xA0]+|[\s\uFEFF\xA0]+$/g, '');
}

/*
num (Number)
After Effects does some really weird math.
Two items (like layer OUT point and a keyframe) which are at seemingly the same
point in time, may return different time values. The difference is around 10th
decimal place. In most cases it doesn't matter, but can seriously break
comparisons when checking which of items is earlier in time.
These time values may appear
*/

function fixAEMath (num) {
  var precision = 100000; // probably 1000 would work just as good
  num = Math.round(num * precision) / precision;
  return num;
}
