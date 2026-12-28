import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  FolderOpen,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
  XCircle
} from 'lucide-react';

const IMAGE_EXT_RE = /\.(png|jpe?g|webp)$/i;

export default function ImageTranslatorModal({
  open,
  hasSelectedVideo = false,
  onUseAsIntroThumb,
  onNotify,
  onClose
}) {
  const [items, setItems] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [outputDir, setOutputDir] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isBatchRunning, setIsBatchRunning] = useState(false);

  const selectedItem = items.find((it) => it.id === selectedId) || items[0] || null;

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape' && !isBatchRunning) onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, isBatchRunning, onClose]);

  const appendImageEntries = useCallback((picked = []) => {
    const valid = (picked || []).filter(
      (f) => f?.filePath && IMAGE_EXT_RE.test(String(f.filePath))
    );
    if (valid.length === 0) {
      onNotify?.('សូមជ្រើសរើសឯកសាររូបភាព (.jpg, .jpeg, .png, .webp)', 'warn');
      return;
    }
    setItems((prev) => {
      const existing = new Set(prev.map((x) => x.filePath));
      const added = [];
      for (const f of valid) {
        if (existing.has(f.filePath)) continue;
        existing.add(f.filePath);
        added.push({
          id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          filePath: f.filePath,
          name: f.name || f.filePath.split(/[\\/]/).pop() || 'image.jpg',
          sourceMediaUrl:
            f.mediaUrl || `media://image?path=${encodeURIComponent(f.filePath)}`,
          status: 'queued',
          outputPath: '',
          outputFilename: '',
          resultMediaUrl: '',
          khmerTitle: '',
          customKhmerText: '',
          customOutputFilename: '',
          error: ''
        });
      }
      if (added.length > 0) {
        setSelectedId((cur) => cur || added[0].id);
      }
      return [...prev, ...added];
    });
  }, [onNotify]);

  const handlePickImages = async () => {
    const picked = await window.odApi?.openImagesDialog?.();
    if (Array.isArray(picked) && picked.length > 0) {
      appendImageEntries(picked);
    }
  };

  const handleSelectOutputDir = async () => {
    const dir = await window.odApi?.selectImageOutputDir?.(outputDir);
    if (dir) setOutputDir(dir);
  };

  const translateSingleItem = useCallback(
    async (itemSnapshot) => {
      const id = itemSnapshot.id;
      setItems((prev) =>
        prev.map((it) =>
          it.id === id ? { ...it, status: 'processing', error: '' } : it
        )
      );
      try {
        const res = await window.odApi?.translateImage?.({
          imagePath: itemSnapshot.filePath,
          outputDir,
          outputFilename: itemSnapshot.customOutputFilename || '',
          customKhmerText: itemSnapshot.customKhmerText || ''
        });
        if (!res?.ok || !res?.outputPath) {
          throw new Error(res?.error || 'Image translation failed');
        }
        setItems((prev) =>
          prev.map((it) =>
            it.id === id
              ? {
                  ...it,
                  status: 'done',
                  outputPath: res.outputPath,
                  outputFilename: res.filename || '',
                  resultMediaUrl: `${res.mediaUrl}${res.mediaUrl.includes('?') ? '&' : '?'}t=${Date.now()}`,
                  khmerTitle: res.khmerTitle || it.khmerTitle,
                  error: ''
                }
              : it
          )
        );
        return true;
      } catch (err) {
        const msg = String(err?.message || 'មិនអាចបកប្រែរូបភាពបានទេ');
        setItems((prev) =>
          prev.map((it) =>
            it.id === id ? { ...it, status: 'error', error: msg } : it
          )
        );
        return false;
      }
    },
    [outputDir]
  );

  const handleTranslateSelected = async () => {
    if (!selectedItem || selectedItem.status === 'processing' || isBatchRunning) return;
    setIsBatchRunning(true);
    try {
      const ok = await translateSingleItem(selectedItem);
      onNotify?.(
        ok ? 'បកប្រែរូបភាពទៅខ្មែររួចរាល់!' : 'បកប្រែរូបភាពបរាជ័យ — សូមព្យាយាមម្តងទៀត',
        ok ? 'success' : 'error'
      );
    } finally {
      setIsBatchRunning(false);
    }
  };

  const handleTranslateAll = async () => {
    if (isBatchRunning) return;
    const targets = items.filter((it) => it.status === 'queued' || it.status === 'error');
    if (targets.length === 0) return;
    setIsBatchRunning(true);
    let okCount = 0;
    try {
      let cursor = 0;
      const workerCount = Math.min(2, targets.length);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (cursor < targets.length) {
            const idx = cursor++;
            const ok = await translateSingleItem(targets[idx]);
            if (ok) okCount += 1;
          }
        })
      );
      onNotify?.(
        `បកប្រែរូបភាពរួចរាល់ ${okCount}/${targets.length}`,
        okCount === targets.length ? 'success' : 'warn'
      );
    } finally {
      setIsBatchRunning(false);
    }
  };

  if (!open) return null;

  const pendingCount = items.filter((it) => it.status === 'queued' || it.status === 'error').length;
  const doneCount = items.filter((it) => it.status === 'done').length;

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-md flex items-center justify-center p-4 select-none"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setIsDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        const files = e.dataTransfer?.files;
        if (!files || files.length === 0) return;
        const paths = window.odApi?.getPathsFromFiles?.(files) || [];
        appendImageEntries(
          paths.map((p) => ({
            filePath: p,
            name: p.split(/[\\/]/).pop() || 'image.jpg'
          }))
        );
      }}
    >
      <div className="mac-popover v30-popover-anim relative w-full max-w-5xl h-[86vh] rounded-2xl overflow-hidden flex flex-col">
        {isDragging && (
          <div className="pointer-events-none absolute inset-2 z-30 rounded-2xl border-2 border-dashed border-[#0A84FF] bg-black/80 backdrop-blur-xl flex flex-col items-center justify-center gap-2">
            <UploadCloud className="w-10 h-10 text-[#64D2FF] animate-bounce" />
            <p className="text-[14px] font-semibold text-white khmer-safe">
              ទម្លាក់រូបភាពនៅទីនេះដើម្បីបកប្រែទៅអក្សរខ្មែរ
            </p>
          </div>
        )}

        {/* Header */}
        <div className="shrink-0 mac-toolbar px-5 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#0A84FF]/18 border border-[#0A84FF]/45 flex items-center justify-center">
              <ImageIcon className="w-4 h-4 text-[#64D2FF]" />
            </div>
            <div>
              <h2 className="text-[14.5px] font-semibold text-white khmer-safe">
                បកប្រែរូបភាពទៅអក្សរខ្មែរ (AI Image / Poster Translator)
              </h2>
              <p className="text-[11.5px] text-white/55 khmer-safe">
                លុបអក្សរដើមលើ Poster / Thumbnail ហើយដាក់អក្សរខ្មែរតាមស្ទីលដើម និងដាក់ឈ្មោះឯកសារជាខ្មែរស្វ័យប្រវត្តិ
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {items.length > 0 && (
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-white/[0.08] border border-white/[0.12] text-white/80">
                {doneCount}/{items.length} Done
              </span>
            )}
            <button
              type="button"
              disabled={isBatchRunning}
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/[0.12] text-white/60 hover:text-white disabled:opacity-40 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Left Panel: Controls & Queue */}
          <div className="w-full lg:w-[340px] shrink-0 border-b lg:border-b-0 lg:border-r border-white/[0.10] bg-black/20 p-3.5 flex flex-col gap-3 overflow-y-auto">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isBatchRunning}
                onClick={handlePickImages}
                className="mac-btn-primary flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-[12px] font-semibold disabled:opacity-50 khmer-safe"
              >
                <ImagePlus className="w-4 h-4 shrink-0" />
                <span>ជ្រើសរើសរូបភាព</span>
              </button>

              {items.length > 0 && (
                <button
                  type="button"
                  disabled={isBatchRunning}
                  onClick={() => {
                    setItems([]);
                    setSelectedId(null);
                  }}
                  title="សម្អាតបញ្ជី"
                  className="p-2 rounded-xl bg-white/[0.07] hover:bg-[#FF453A]/20 border border-white/[0.12] hover:border-[#FF453A]/45 text-white/70 hover:text-[#ff9f99] disabled:opacity-40 transition"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Output folder */}
            <div className="rounded-xl border border-white/[0.10] bg-white/[0.04] p-2.5 flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-white/65 khmer-safe">
                  ទីតាំង Save រូបបកប្រែរួច
                </span>
                {outputDir && (
                  <button
                    type="button"
                    disabled={isBatchRunning}
                    onClick={() => setOutputDir('')}
                    className="text-[10.5px] text-[#64D2FF] hover:underline khmer-safe"
                  >
                    ប្រើ Folder ដើម
                  </button>
                )}
              </div>
              <button
                type="button"
                disabled={isBatchRunning}
                onClick={handleSelectOutputDir}
                className="w-full flex items-center justify-between gap-2 rounded-lg bg-black/30 hover:bg-black/45 border border-white/[0.10] px-2.5 py-1.5 text-[11px] text-white/85 transition text-left"
              >
                <span className="truncate khmer-safe">
                  {outputDir || 'រក្សាទុកក្នុង Folder ដើមរបស់រូបភាព'}
                </span>
                <FolderOpen className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" />
              </button>
            </div>

            {/* Custom options for selected image */}
            {selectedItem && (
              <div className="rounded-xl border border-white/[0.10] bg-white/[0.04] p-2.5 flex flex-col gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-white/70 khmer-safe">
                    កែអក្សរខ្មែរចង់ដាក់លើរូប (ទទេ = បកប្រែ Auto)
                  </span>
                  <textarea
                    rows={2}
                    disabled={selectedItem.status === 'processing' || isBatchRunning}
                    value={selectedItem.customKhmerText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setItems((prev) =>
                        prev.map((it) =>
                          it.id === selectedItem.id ? { ...it, customKhmerText: val } : it
                        )
                      );
                    }}
                    placeholder="ឧ. ត្រឡប់មកវិញម៉ឺនដង ទទួលសិស្សកសាងគ្រឹះ..."
                    className="w-full rounded-lg bg-black/35 border border-white/[0.12] px-2.5 py-1.5 text-[12px] text-[#f5f5f7] focus:outline-none focus:border-[#0A84FF] khmer-safe resize-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-white/70 khmer-safe">
                    ឈ្មោះឯកសារ Save (ទទេ = ដាក់តាមអក្សរខ្មែរលើរូប)
                  </span>
                  <input
                    type="text"
                    disabled={selectedItem.status === 'processing' || isBatchRunning}
                    value={selectedItem.customOutputFilename}
                    onChange={(e) => {
                      const val = e.target.value;
                      setItems((prev) =>
                        prev.map((it) =>
                          it.id === selectedItem.id ? { ...it, customOutputFilename: val } : it
                        )
                      );
                    }}
                    placeholder="Auto: ចំណងជើងខ្មែរ.jpg"
                    className="w-full rounded-lg bg-black/35 border border-white/[0.12] px-2.5 py-1.5 text-[12px] text-[#f5f5f7] focus:outline-none focus:border-[#0A84FF] khmer-safe"
                  />
                </label>
              </div>
            )}

            {/* Image list */}
            <div className="flex-1 min-h-[120px] flex flex-col gap-1.5 overflow-y-auto">
              {items.length === 0 ? (
                <div className="flex-1 rounded-xl border border-dashed border-white/[0.14] bg-white/[0.02] flex flex-col items-center justify-center text-center p-4 gap-2">
                  <UploadCloud className="w-7 h-7 text-white/35" />
                  <p className="text-[12px] text-white/55 khmer-safe">
                    អូសទម្លាក់រូបភាព ឬចុច «ជ្រើសរើសរូបភាព» ខាងលើ
                  </p>
                </div>
              ) : (
                items.map((it) => {
                  const active = selectedItem?.id === it.id;
                  return (
                    <div
                      key={it.id}
                      onClick={() => setSelectedId(it.id)}
                      className={[
                        'rounded-xl border p-2 flex items-center gap-2.5 cursor-pointer transition',
                        active
                          ? 'bg-[#0A84FF]/16 border-[#0A84FF]/55'
                          : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.10]'
                      ].join(' ')}
                    >
                      <img
                        src={it.resultMediaUrl || it.sourceMediaUrl}
                        alt={it.name}
                        className="w-11 h-14 object-cover rounded-lg border border-white/[0.12] bg-black/40 shrink-0"
                        draggable={false}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="text-[12px] font-semibold text-white truncate khmer-safe">
                          {it.outputFilename || it.name}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] khmer-safe">
                          {it.status === 'processing' && (
                            <span className="inline-flex items-center gap-1 text-[#64D2FF]">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              កំពុងបកប្រែរូប...
                            </span>
                          )}
                          {it.status === 'done' && (
                            <span className="inline-flex items-center gap-1 text-[#30D158]">
                              <CheckCircle2 className="w-3 h-3" />
                              រួចរាល់
                            </span>
                          )}
                          {it.status === 'error' && (
                            <span className="inline-flex items-center gap-1 text-[#FF453A] truncate" title={it.error}>
                              <XCircle className="w-3 h-3 shrink-0" />
                              <span className="truncate">{it.error || 'បរាជ័យ'}</span>
                            </span>
                          )}
                          {it.status === 'queued' && (
                            <span className="text-white/50">រង់ចាំបកប្រែ</span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={it.status === 'processing'}
                        onClick={(e) => {
                          e.stopPropagation();
                          setItems((prev) => prev.filter((x) => x.id !== it.id));
                        }}
                        className="p-1 rounded-lg text-white/40 hover:text-[#ff9f99] hover:bg-[#FF453A]/15 disabled:opacity-30 transition"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Action buttons */}
            <div className="shrink-0 flex flex-col gap-2 pt-1">
              {pendingCount > 1 && (
                <button
                  type="button"
                  disabled={isBatchRunning}
                  onClick={handleTranslateAll}
                  className="mac-btn-green w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-[12.5px] font-bold disabled:opacity-45 khmer-safe"
                >
                  {isBatchRunning ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>បកប្រែទាំងអស់ ({pendingCount})</span>
                </button>
              )}

              {selectedItem && (
                <button
                  type="button"
                  disabled={isBatchRunning || selectedItem.status === 'processing'}
                  onClick={handleTranslateSelected}
                  className="mac-btn-primary w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-[12.5px] font-semibold disabled:opacity-45 khmer-safe"
                >
                  {selectedItem.status === 'processing' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : selectedItem.status === 'done' ? (
                    <RefreshCw className="w-4 h-4" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>
                    {selectedItem.status === 'processing'
                      ? 'កំពុងបកប្រែ...'
                      : selectedItem.status === 'done'
                        ? 'បកប្រែរូបនេះម្តងទៀត'
                        : 'បកប្រែរូបភាពនេះ'}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Right Panel: Side-by-side Original vs Khmer Preview */}
          <div className="flex-1 min-w-0 min-h-0 p-4 flex flex-col gap-3 overflow-hidden bg-[#121318]/60">
            {!selectedItem ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center gap-3">
                <div className="w-16 h-16 rounded-2xl bg-white/[0.05] border border-white/[0.10] flex items-center justify-center">
                  <ImageIcon className="w-8 h-8 text-[#64D2FF]/75" />
                </div>
                <div className="space-y-1 max-w-md">
                  <p className="text-[14px] font-semibold text-white khmer-safe">
                    បកប្រែរូបភាព Poster / Thumbnail ទៅជាភាសាខ្មែរ
                  </p>
                  <p className="text-[12px] text-white/55 khmer-safe">
                    ជ្រើសរើស ឬទម្លាក់រូបភាពដែលមានអក្សរចិន/បរទេស — AI នឹងលុបអក្សរដើម ហើយសរសេរអក្សរខ្មែរដោយរក្សា Background & តួអង្គដដែល។
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Original */}
                  <div className="min-h-0 flex flex-col rounded-2xl border border-white/[0.12] bg-black/35 overflow-hidden">
                    <div className="shrink-0 px-3 py-2 border-b border-white/[0.08] flex items-center justify-between text-[11.5px]">
                      <span className="font-semibold text-white/80 khmer-safe">រូបភាពដើម (Original)</span>
                      <span className="text-white/45 truncate max-w-[180px]" title={selectedItem.filePath}>
                        {selectedItem.name}
                      </span>
                    </div>
                    <div className="flex-1 min-h-0 p-2 flex items-center justify-center overflow-hidden">
                      <img
                        src={selectedItem.sourceMediaUrl}
                        alt={selectedItem.name}
                        className="max-w-full max-h-full object-contain rounded-lg"
                      />
                    </div>
                  </div>

                  {/* Translated */}
                  <div className="min-h-0 flex flex-col rounded-2xl border border-white/[0.12] bg-black/35 overflow-hidden">
                    <div className="shrink-0 px-3 py-2 border-b border-white/[0.08] flex items-center justify-between text-[11.5px]">
                      <span className="font-semibold text-[#64D2FF] khmer-safe">
                        រូបភាពបកប្រែរួច (Khmer)
                      </span>
                      {selectedItem.outputFilename && (
                        <span className="text-[#30D158] truncate max-w-[200px] khmer-safe" title={selectedItem.outputPath}>
                          {selectedItem.outputFilename}
                        </span>
                      )}
                    </div>
                    <div className="flex-1 min-h-0 p-2 flex items-center justify-center overflow-hidden">
                      {selectedItem.status === 'processing' ? (
                        <div className="flex flex-col items-center gap-2.5 text-center px-4">
                          <Loader2 className="w-8 h-8 animate-spin text-[#64D2FF]" />
                          <span className="text-[12.5px] text-white/75 khmer-safe">
                            កំពុងលុបអក្សរដើម និងបកប្រែជាអក្សរខ្មែរ... (~30-45s)
                          </span>
                        </div>
                      ) : selectedItem.resultMediaUrl ? (
                        <img
                          src={selectedItem.resultMediaUrl}
                          alt={selectedItem.outputFilename || 'Translated'}
                          className="max-w-full max-h-full object-contain rounded-lg"
                        />
                      ) : selectedItem.status === 'error' ? (
                        <div className="max-w-sm rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/10 p-3 text-center text-[12px] text-[#ffb3ae] break-words">
                          {selectedItem.error}
                        </div>
                      ) : (
                        <span className="text-[12px] text-white/45 khmer-safe text-center px-4">
                          ចុច «បកប្រែរូបភាពនេះ» នៅខាងឆ្វេងដើម្បីបង្កើតរូបភាពខ្មែរ
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Output details & actions */}
                {selectedItem.outputPath && (
                  <div className="shrink-0 rounded-xl border border-[#30D158]/35 bg-[#30D158]/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      {selectedItem.khmerTitle && (
                        <div className="text-[12px] font-semibold text-[#c9ffd7] truncate khmer-safe">
                          ចំណងជើងខ្មែរ៖ {selectedItem.khmerTitle}
                        </div>
                      )}
                      <div className="text-[11px] font-mono text-white/65 truncate" title={selectedItem.outputPath}>
                        {selectedItem.outputPath}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => window.odApi?.showInFolder?.(selectedItem.outputPath)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.10] hover:bg-white/[0.18] border border-white/[0.16] px-2.5 py-1.5 text-[11.5px] font-medium text-white transition khmer-safe"
                      >
                        <FolderOpen className="w-3.5 h-3.5 text-[#FF9F0A]" />
                        <span>បើកក្នុង Folder</span>
                      </button>

                      {hasSelectedVideo && onUseAsIntroThumb && (
                        <button
                          type="button"
                          onClick={() => {
                            onUseAsIntroThumb({
                              enabled: true,
                              filePath: selectedItem.outputPath,
                              mediaUrl: selectedItem.resultMediaUrl,
                              name: selectedItem.outputFilename || selectedItem.name
                            });
                            onNotify?.('បានដាក់រូបភាពបកប្រែរួចជា Intro Thumbnail!', 'success');
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#BF5AF2]/22 hover:bg-[#BF5AF2]/35 border border-[#BF5AF2]/50 px-2.5 py-1.5 text-[11.5px] font-semibold text-[#efd9ff] transition khmer-safe"
                        >
                          <ImagePlus className="w-3.5 h-3.5" />
                          <span>ប្រើជា Intro Thumb</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
