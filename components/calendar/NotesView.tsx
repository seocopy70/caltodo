'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import type { MutableRefObject, ReactNode } from 'react';
import { api } from '../../lib/api-client';
import { format } from 'date-fns';
import { ko } from 'date-fns/locale';
import { Plus, Trash2, StickyNote, Archive, RotateCcw, Star, LayoutGrid, List, Folder, FolderPlus, Pencil, X, ChevronDown, Check, ShieldCheck, ShieldOff, Lock } from 'lucide-react';
import NoteViewModal from './NoteViewModal';
import SecureFolderModal from './SecureFolderModal';
import FolderModal from './FolderModal';
import NoteContent, { toggleChecklistLine } from './NoteContent';
import { getFolderColor } from '../../lib/folderColor';
import { ModalBackCloseGuard, isAnyModalOpen } from '../../lib/useModalBackClose';


function SearchHighlightedText({ text, query, matchBase = 0, matchRefs, matchKeyPrefix = '', activeMatchIndex = -1 }: {
  text: string;
  query: string;
  matchBase?: number;
  matchRefs: MutableRefObject<Record<string, HTMLElement | null>>;
  matchKeyPrefix?: string;
  activeMatchIndex?: number;
}) {
  if (!query) return <>{text}</>;
  const lower = text.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let index = lower.indexOf(query);
  let localMatch = 0;
  while (index !== -1) {
    if (index > cursor) parts.push(<span key={`t-${cursor}`}>{text.slice(cursor, index)}</span>);
    const matchIndex = matchBase + localMatch;
    const refKey = `${matchKeyPrefix}:${matchIndex}`;
    parts.push(
      <mark
        key={`m-${index}`}
        ref={(el) => { matchRefs.current[refKey] = el; }}
        className={`bg-amber-300 dark:bg-amber-500/60 text-inherit rounded px-0.5 ${activeMatchIndex === matchIndex ? 'ring-2 ring-amber-500' : 'ring-2 ring-transparent'}`}
      >
        {text.slice(index, index + query.length)}
      </mark>
    );
    cursor = index + query.length;
    localMatch += 1;
    index = lower.indexOf(query, cursor);
  }
  if (cursor < text.length) parts.push(<span key={`t-end-${cursor}`}>{text.slice(cursor)}</span>);
  return <>{parts}</>;
}

function secureMatchCount(text: string, query: string) {
  if (!query) return 0;
  const lower = text.toLowerCase();
  let count = 0;
  let index = lower.indexOf(query);
  while (index !== -1) {
    count += 1;
    index = lower.indexOf(query, index + Math.max(1, query.length));
  }
  return count;
}

function SecureMatchNav({ index, count, onMove }: { index: number; count: number; onMove: (delta: -1 | 1) => void }) {
  return (
    <div className="flex items-center justify-end gap-1 mt-1.5">
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onMove(-1); }}
        aria-label="이 메모의 이전 검색 결과"
        className="px-2 py-0.5 rounded-md text-base font-bold text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
      >‹</button>
      <span className="min-w-[3.5rem] text-center text-[11px] font-bold text-slate-500 dark:text-slate-400">{index + 1} / {count}</span>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onMove(1); }}
        aria-label="이 메모의 다음 검색 결과"
        className="px-2 py-0.5 rounded-md text-base font-bold text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
      >›</button>
    </div>
  );
}

function SecureSearchContent({ content, format, query, noteId, activeMatchIndex, matchRefs, onToggleLine, snippetOnly = false }: {
  content: string;
  format?: string;
  query: string;
  noteId: string;
  activeMatchIndex: number;
  matchRefs: MutableRefObject<Record<string, HTMLElement | null>>;
  onToggleLine?: (idx: number) => void;
  snippetOnly?: boolean;
}) {
  const allLines = (content || '').split('\n');
  let lines = allLines;
  let lineStartOffset = 0;
  if (snippetOnly && query) {
    let seen = 0;
    let activeLine = 0;
    for (let i = 0; i < allLines.length; i++) {
      const rawLine = allLines[i] || '';
      const prefix = format === 'checklist' ? (rawLine.match(/^\[( |x)\]\s?/i)?.[0]?.length || 0) : 0;
      const count = secureMatchCount(rawLine.slice(prefix), query);
      if (activeMatchIndex < seen + count) { activeLine = i; break; }
      seen += count;
    }
    // 일치하는 줄을 가운데 두고 위아래 3줄씩(총 7줄). 메모 끝에 가까우면 부족한 줄만큼 위쪽을 더 보여준다.
    const SNIPPET_LINES = 7;
    const SNIPPET_BEFORE = Math.floor(SNIPPET_LINES / 2);
    lineStartOffset = Math.min(Math.max(0, activeLine - SNIPPET_BEFORE), Math.max(0, allLines.length - SNIPPET_LINES));
    lines = allLines.slice(lineStartOffset, Math.min(allLines.length, lineStartOffset + SNIPPET_LINES));
  }
  const prefixLengths = format === 'checklist'
    ? lines.map((line) => {
        const m = line.match(/^\[( |x)\]\s?/i);
        return m ? m[0].length : 0;
      })
    : lines.map(() => 0);
  const contentMatchOffset = (lineIndex: number) => {
    const line = lines[lineIndex] || '';
    const prefix = prefixLengths[lineIndex] || 0;
    const visibleText = line.slice(prefix);
    const before = visibleText.toLowerCase().indexOf(query);
    if (before < 0) return 0;
    let count = 0;
    for (let i = 0; i < lineIndex; i++) {
      count += secureMatchCount(lines[i].slice(prefixLengths[i] || 0), query);
    }
    if (snippetOnly) {
      for (let i = 0; i < lineStartOffset; i++) {
        const raw = allLines[i] || '';
        const prefixLen = format === 'checklist' ? (raw.match(/^\[( |x)\]\s?/i)?.[0]?.length || 0) : 0;
        count += secureMatchCount(raw.slice(prefixLen), query);
      }
    }
    return count;
  };

  if (format === 'checklist') {
    return (
      <div className="break-words [overflow-wrap:anywhere]">
        {lines.map((line, i) => {
          if (!line.trim()) return <div key={i} className="h-2" />;
          const m = line.match(/^\[( |x)\]\s?(.*)$/i);
          const checked = m ? m[1].toLowerCase() === 'x' : false;
          const text = m ? m[2] : line;
          const base = contentMatchOffset(i);
          return (
            <div key={i} className="flex items-start gap-2 py-0.5">
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onToggleLine?.(i + lineStartOffset); }}
                className={`mt-0.5 w-4 h-4 shrink-0 rounded border-2 flex items-center justify-center ${checked ? 'bg-blue-600 border-blue-600' : 'border-slate-400 dark:border-slate-500'}`}
              >
                {checked && <span className="text-white text-[10px] leading-none">✓</span>}
              </button>
              <span className={`min-w-0 ${checked ? 'line-through text-slate-400 dark:text-slate-600' : ''}`}>
                <SearchHighlightedText text={text} query={query} matchBase={base} matchRefs={matchRefs} matchKeyPrefix={noteId} activeMatchIndex={activeMatchIndex} />
              </span>
            </div>
          );
        })}
      </div>
    );
  }

  if (format === 'numbered') {
    // 스니펫(앞뒤 3줄씩 총 7줄만 보여주는 경우)에서도 원래 메모의 번호가 유지되도록, 잘려나간 앞부분의 빈 줄 아닌 줄 수만큼 번호를 이어 붙인다.
    let n = snippetOnly ? allLines.slice(0, lineStartOffset).filter((l) => l.trim()).length : 0;
    return (
      <div className="break-words [overflow-wrap:anywhere]">
        {lines.map((line, i) => {
          if (!line.trim()) return <div key={i} className="h-2" />;
          n++;
          const base = contentMatchOffset(i);
          return (
            <div key={i} className="flex gap-2 py-0.5">
              <span className="shrink-0 font-bold opacity-60">{n}.</span>
              <span className="min-w-0">
                <SearchHighlightedText text={line} query={query} matchBase={base} matchRefs={matchRefs} matchKeyPrefix={noteId} activeMatchIndex={activeMatchIndex} />
              </span>
            </div>
          );
        })}
      </div>
    );
  }

  const plainBase = snippetOnly
    ? allLines.slice(0, lineStartOffset).reduce((sum, l) => sum + secureMatchCount(l, query), 0)
    : 0;
  return (
    <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
      <SearchHighlightedText text={snippetOnly ? lines.join('\n') : content} query={query} matchBase={plainBase} matchRefs={matchRefs} matchKeyPrefix={noteId} activeMatchIndex={activeMatchIndex} />
    </div>
  );
}


export default function NotesView({ notes, folders = [], user, onNotify, onRefresh, onNewNote, onEditNote, onPatchNote, onSwipeHint, secureSearchQuery = '', onSecureSearchModeChange, secureSearchRequest = null, onSecureSearchRequestHandled, onSecureUnlockCancel }: any) {
  const [showTrash, setShowTrash] = useState(false);
  // 삭제된 메모는 매번 앱을 열 때마다 같이 안 불러오고, 보관함을 실제로 펼쳤을 때만 따로 불러옴
  // (평소엔 안 쓰는 데이터라 매번 가져오면 그만큼 느려짐)
  const [trashNotes, setTrashNotes] = useState<any[]>([]);
  const [trashLoaded, setTrashLoaded] = useState(false);
  const [trashLoading, setTrashLoading] = useState(false);
  useEffect(() => {
    if (!showTrash || trashLoaded) return;
    setTrashLoading(true);
    api.notes.list(true)
      .then((res: any) => setTrashNotes((res.notes || []).filter((n: any) => !!n.deletedAt)))
      .catch((err: any) => notify(`보관함 불러오기 실패: ${err.message || err}`, 'error'))
      .finally(() => { setTrashLoaded(true); setTrashLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showTrash, trashLoaded]);
  const [viewingNote, setViewingNote] = useState<any>(null);
  const [viewingDeletedNote, setViewingDeletedNote] = useState<any>(null);
  const [layoutMode, setLayoutMode] = useState<'card' | 'title'>('card');
  // 폰 좁은 화면(약 480px 이하)에서는 카드 2열보다 목록형이 읽기 편해서 기본값으로 사용.
  // 최초 마운트 시 1회만 화면 폭을 확인(이후 사용자가 직접 바꾸면 그 선택을 존중).
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth <= 480) setLayoutMode('title');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [activeFolderId, setActiveFolderId] = useState<string | 'all' | 'none'>('all');
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [noteFolderPickerFor, setNoteFolderPickerFor] = useState<any>(null);
  const [noteFolderPickerAnchor, setNoteFolderPickerAnchor] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const openNoteFolderPicker = (note: any, e: React.MouseEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const width = 176;
    let left = rect.left;
    if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
    if (left < 8) left = 8;
    const spaceBelow = window.innerHeight - rect.bottom;
    if (spaceBelow < 220 && rect.top > spaceBelow) {
      setNoteFolderPickerAnchor({ left, bottom: window.innerHeight - rect.top + 6 });
    } else {
      setNoteFolderPickerAnchor({ left, top: rect.bottom + 6 });
    }
    setNoteFolderPickerFor(note);
  };
  const [secureModal, setSecureModal] = useState<{ folder: any; mode: 'setup' | 'unlock' | 'disable' } | null>(null);
  const [unlockedSecureId, setUnlockedSecureId] = useState<string | null>(null);
  const [secureNotes, setSecureNotes] = useState<any[]>([]);
  const [secureMatchIndexes, setSecureMatchIndexes] = useState<Record<string, number>>({});
  const [secureFocusedMatch, setSecureFocusedMatch] = useState<{ noteId: string; index: number } | null>(null);
  const secureMatchRefs = useRef<Record<string, HTMLElement | null>>({});
  // 전체검색창의 "보안메모에서 검색" 바로가기: 보안폴더로 이동해 잠금해제 창(PIN/지문)을 연다.
  // 잠금해제에 성공하면 page.tsx가 보관해둔 검색어가 보안검색 창에 채워진다.
  const handledSecureRequestRef = useRef<any>(null);
  useEffect(() => {
    if (!secureSearchRequest || handledSecureRequestRef.current === secureSearchRequest) return;
    const target = folders.find((f: any) => f.isSecure);
    handledSecureRequestRef.current = secureSearchRequest;
    onSecureSearchRequestHandled?.();
    if (!target) { onSecureUnlockCancel?.(); return; }
    setActiveFolderId(target.id);
    if (unlockedSecureId !== target.id) setSecureModal({ folder: target, mode: 'unlock' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secureSearchRequest]);
  const [expandedCardIds, setExpandedCardIds] = useState<Set<string>>(new Set());
  const toggleCardExpanded = (id: string) => setExpandedCardIds((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const notify = onNotify || (() => {});
  const secureFolder = folders.find((f: any) => f.isSecure) || null;

  // notes prop은 이제 삭제 안 된 메모만 들어있음(삭제된 건 보관함을 펼칠 때 trashNotes로 따로 불러옴)
  const allActiveNotes = (notes || []).filter((n: any) => !n.deletedAt);
  const visibleSecureNotes = secureNotes.filter((n: any) => !n.deletedAt && n.folderId === secureFolder?.id);
  const deletedNotes = trashNotes;
  // 보안폴더 메모는 '전체' 보기 등에서는 숨기고, 그 폴더를 잠금 해제하고 들어갔을 때만 보여줌
  const visibleForAll = secureFolder ? allActiveNotes.filter((n: any) => n.folderId !== secureFolder.id) : allActiveNotes;

  const isInUnlockedSecureFolder = activeFolderId === secureFolder?.id && unlockedSecureId === secureFolder?.id;
  const activeNotesBeforeSearch = activeFolderId === 'all'
    ? visibleForAll.filter((n: any) => !n.showToday) // 별표(오늘 탭 표시)된 메모는 전체보기에서 숨김 — 오늘 탭에서 확인
    : activeFolderId === 'none'
      ? visibleForAll.filter((n: any) => !n.folderId)
      : activeFolderId === secureFolder?.id
        ? (isInUnlockedSecureFolder ? visibleSecureNotes : [])
        : visibleForAll.filter((n: any) => n.folderId === activeFolderId);
  // 보안폴더 안에서만 쓰는 로컬 검색(전역 검색은 보안폴더 메모를 애초에 제외하므로 별도로 둠)
  // 검색어는 상단 검색창(page.tsx)에서 내려온다 — 잠금 해제된 보안폴더 안에서만 적용.
  const secureQuery = isInUnlockedSecureFolder ? String(secureSearchQuery || '').trim().toLowerCase() : '';
  const activeNotes = secureQuery
    ? activeNotesBeforeSearch.filter((n: any) => `${n.title} ${n.content || ''}`.toLowerCase().includes(secureQuery))
    : activeNotesBeforeSearch;

  // 잠금 해제된 보안폴더에 있는 동안 상단 검색창을 "보안검색"으로 바꾸도록 알린다(폴더를 나가거나 탭을 떠나면 해제).
  useEffect(() => {
    onSecureSearchModeChange?.(isInUnlockedSecureFolder);
  }, [isInUnlockedSecureFolder, onSecureSearchModeChange]);
  useEffect(() => () => { onSecureSearchModeChange?.(false); }, [onSecureSearchModeChange]);

  // 보안 검색은 일반 검색과 같은 "메모 단위 결과"를 유지한다.
  // 제목은 검색/강조만 하고, 꺾쇠 이동 대상은 본문에 실제로 등장한 검색 결과만 포함한다.
  useEffect(() => {
    setSecureMatchIndexes({});
    setSecureFocusedMatch(null);
    secureMatchRefs.current = {};
  }, [secureQuery, activeFolderId]);

  useEffect(() => {
    if (!secureFocusedMatch) return;
    const target = secureMatchRefs.current[`${secureFocusedMatch.noteId}:${secureFocusedMatch.index}`];
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
  }, [secureFocusedMatch]);

  const moveSecureNoteMatch = (noteId: string, count: number, delta: number) => {
    if (count <= 1) return;
    setSecureMatchIndexes((prev) => {
      const current = prev[noteId] ?? 0;
      const next = (current + delta + count) % count;
      return { ...prev, [noteId]: next };
    });
    setSecureFocusedMatch((prev) => {
      const current = prev?.noteId === noteId ? prev.index : (secureMatchIndexes[noteId] ?? 0);
      return { noteId, index: (current + delta + count) % count };
    });
  };

  const currentFolderLabel = activeFolderId === 'all' ? '전체' : activeFolderId === 'none' ? '미분류' : (folders.find((f: any) => f.id === activeFolderId)?.name || '전체');
  const currentFolderColor = activeFolderId !== 'all' && activeFolderId !== 'none' ? getFolderColor(activeFolderId, folders) : null;
  const isViewingLockedSecure = activeFolderId === secureFolder?.id && unlockedSecureId !== secureFolder?.id;

  const remove = (id: string) => {
    if (!confirm('메모를 삭제하면 보관함으로 이동합니다. 계속할까요?')) return;
    api.notes.remove(id).then(() => {
      notify('메모를 보관함으로 옮겼습니다.');
      onRefresh?.();
      setTrashLoaded(false); // 보관함을 이미 한 번 봤어도 방금 옮긴 메모가 빠져있지 않도록 다음에 볼 때 다시 불러오게 함
    }).catch((err: any) => notify(`삭제 실패: ${err.message || err}`, 'error'));
  };
  const restore = (id: string) => {
    setTrashNotes((prev) => prev.filter((n) => n.id !== id));
    api.notes.restore(id).then(() => { notify('메모를 복원했습니다.'); onRefresh?.(); }).catch((err: any) => notify(`복원 실패: ${err.message || err}`, 'error'));
  };
  const purge = (id: string) => {
    if (!confirm('이 메모를 완전히 삭제할까요? 되돌릴 수 없습니다.')) return;
    setTrashNotes((prev) => prev.filter((n) => n.id !== id));
    api.notes.purge(id).then(() => { notify('메모를 완전히 삭제했습니다.'); }).catch((err: any) => { notify(`완전 삭제 실패: ${err.message || err}`, 'error'); setTrashLoaded(false); });
  };
  const toggleStar = (note: any) => {
    if (secureFolder && note.folderId === secureFolder.id) return; // 보안폴더 메모는 별표 불가
    onPatchNote?.(note.id, { showToday: !note.showToday });
    api.notes.update(note.id, { title: note.title, content: note.content, showToday: !note.showToday, folderId: note.folderId || null }).catch((err: any) => { notify(`저장 실패: ${err.message || err}`, 'error'); onRefresh?.(); });
  };
  const assignFolder = (note: any, folderId: string | null) => {
    const movingToSecure = !!secureFolder && folderId === secureFolder.id;
    onPatchNote?.(note.id, { folderId, ...(movingToSecure ? { showToday: false } : {}) });
    api.notes.update(note.id, { title: note.title, content: note.content, showToday: movingToSecure ? false : note.showToday, folderId }).catch((err: any) => { notify(`저장 실패: ${err.message || err}`, 'error'); onRefresh?.(); });
  };
  const toggleLine = (note: any, idx: number) => {
    const newContent = toggleChecklistLine(note.content, idx);
    onPatchNote?.(note.id, { content: newContent });
    api.notes.update(note.id, { title: note.title, content: newContent, showToday: note.showToday, folderId: note.folderId || null, format: note.format }).catch((err: any) => { notify(`저장 실패: ${err.message || err}`, 'error'); onRefresh?.(); });
  };

  const [folderModal, setFolderModal] = useState<{ mode: 'add' | 'rename'; folder?: any } | null>(null);
  const saveFolderModal = (name: string, color: string | null) => {
    if (folderModal?.mode === 'rename' && folderModal.folder) {
      const f = folderModal.folder;
      if (name === f.name && color === (f.color || null)) { setFolderModal(null); return; }
      api.noteFolders.rename(f.id, name, color).then(() => onRefresh?.()).catch((err: any) => notify(`저장 실패: ${err.message || err}`, 'error'));
    } else {
      api.noteFolders.create(name, color).then(() => { notify('폴더가 생성되었습니다.'); onRefresh?.(); }).catch((err: any) => notify(`폴더 생성 실패: ${err.message || err}`, 'error'));
    }
    setFolderModal(null);
  };
  const removeFolder = (folder: any) => {
    if (folder.isSecure) { notify('보안폴더는 먼저 해제한 뒤 삭제할 수 있어요.', 'error'); return; }
    if (!confirm(`"${folder.name}" 폴더를 삭제할까요? 폴더 안의 메모는 삭제되지 않고 '미분류'로 이동합니다.`)) return;
    if (activeFolderId === folder.id) setActiveFolderId('all');
    api.noteFolders.remove(folder.id).then(() => { notify('폴더를 삭제했습니다.'); onRefresh?.(); }).catch((err: any) => notify(`삭제 실패: ${err.message || err}`, 'error'));
  };

  const onSecureSuccess = (unlockedNotes: any[] = []) => {
    if (secureModal?.mode === 'unlock') {
      setUnlockedSecureId(secureModal.folder.id);
      setSecureNotes(unlockedNotes);
    }
    if (secureModal?.mode === 'disable') {
      setUnlockedSecureId(null);
      setSecureNotes([]);
      if (activeFolderId === secureModal.folder.id) setActiveFolderId('all');
    }
    setSecureModal(null);
    onRefresh?.();
  };

  const selectFolder = (id: string | 'all' | 'none') => {
    // 보안폴더를 벗어나 다른 폴더로 이동하면 잠금 해제 상태를 초기화해서, 다시 들어올 때 비번을
    // 재확인하도록 함(같은 탭 안에서 폴더만 바꾸는 경우엔 컴포넌트가 그대로 유지되어 이전엔 안 풀렸었음).
    if (secureFolder && activeFolderId === secureFolder.id && id !== secureFolder.id) {
      setUnlockedSecureId(null);
      setSecureNotes([]);
    }
    setActiveFolderId(id);
    setFolderPickerOpen(false);
    if (secureFolder && id === secureFolder.id && unlockedSecureId !== secureFolder.id) {
      setSecureModal({ folder: secureFolder, mode: 'unlock' });
    }
  };

  // 화면 맨 위에서 시작해 아래로 스와이프하면 다음 폴더로 이동(전체 → 폴더들 → 미분류 → 전체).
  // 보안폴더는 스와이프만으로 잠금해제 창이 불쑥 뜨지 않도록 순환 대상에서 제외(직접 탭해서 들어가야 함).
  // "맨 위에서 시작"만 인정해서, 목록을 위로 스크롤하려는 일반적인 손짓과 섞이지 않게 함.
  const folderSwipeStart = useRef<{ x: number; y: number; atTop: boolean } | null>(null);
  const handleFolderSwipeStart = (e: React.TouchEvent) => {
    if (e.touches.length > 1) { folderSwipeStart.current = null; return; } // 두 손가락(핀치)은 스와이프가 아님
    const doc = (document.scrollingElement || document.documentElement) as HTMLElement;
    folderSwipeStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, atTop: doc.scrollTop <= 1 };
  };
  const handleFolderSwipeEnd = (e: React.TouchEvent) => {
    const start = folderSwipeStart.current;
    folderSwipeStart.current = null;
    if (!start || !start.atTop || isAnyModalOpen()) return; // 메모 수정창 등 모달이 열려있으면 그 안의 스크롤이 폴더 전환으로 이어지지 않게 함
    const deltaX = e.changedTouches[0].clientX - start.x;
    const deltaY = e.changedTouches[0].clientY - start.y;
    if (Math.abs(deltaY) < Math.abs(deltaX) * 1.5) return;
    if (deltaY < 60) return;
    const cycle: Array<string> = ['all', ...folders.filter((f: any) => !f.isSecure).map((f: any) => f.id), 'none'];
    const idx = cycle.indexOf(activeFolderId);
    const next = cycle[(idx + 1 + cycle.length) % cycle.length];
    selectFolder(next as any);
    const label = next === 'all' ? '전체' : next === 'none' ? '미분류' : (folders.find((f: any) => f.id === next)?.name || '');
    onSwipeHint?.(`📁 ${label}`);
  };

  return <div
    className="max-w-2xl mx-auto space-y-4 p-2"
    // 목록이 짧아서 화면 아래쪽에 빈 공간이 남을 때도 그 빈 공간에서 시작한 스와이프가
    // 폴더 전환으로 이어지도록, 이 컨테이너 자체가 화면 남은 높이만큼 차지하게 함(min-height).
    style={{ minHeight: 'calc(100dvh - 130px)' }}
    onTouchStart={handleFolderSwipeStart}
    onTouchEnd={handleFolderSwipeEnd}
  >
    {/* 폴더(아이콘만) + 새 메모 + 카드/목록 토글을 한 줄로 */}
    <div className="flex items-center gap-2">
      <button onClick={() => onNewNote?.()} className="flex-1 flex items-center justify-center gap-2 px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800/50 rounded-xl border border-slate-200 dark:border-slate-700/50 shadow-sm dark:shadow-xl text-slate-500 dark:text-slate-400 hover:border-blue-500/50 transition font-bold text-sm"><Plus className="w-5 h-5" /> 새 메모</button>

      <div className="relative shrink-0">
        <button onClick={() => setFolderPickerOpen(true)} title={currentFolderLabel} className="px-2 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800">
          <Folder className={`w-5 h-5 ${currentFolderColor ? currentFolderColor.text : 'text-slate-500'}`} />
        </button>
        {folderPickerOpen && (
          <>
            <ModalBackCloseGuard onClose={() => setFolderPickerOpen(false)} />
            {/* 탭스루(tap-through) 방지: 위 TodoView.tsx 폴더 배경과 동일한 이유 */}
            {/* onClick으로 닫음(pointerdown+preventDefault 방식은 되돌림, TodoView.tsx와 동일한 이유) */}
            <div className="fixed inset-0 z-40" onClick={() => setFolderPickerOpen(false)} onTouchStart={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()} />
            <div className="fixed top-28 right-2 z-50 w-64 max-h-80 overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-2 space-y-0.5" onTouchStart={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()}>
              <button onClick={() => selectFolder('all')} className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-bold">
                <span>전체</span>{activeFolderId === 'all' && <Check className="w-4 h-4 text-blue-500" />}
              </button>
              <button onClick={() => selectFolder('none')} className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-bold">
                <span>미분류</span>{activeFolderId === 'none' && <Check className="w-4 h-4 text-blue-500" />}
              </button>
              {folders.length > 0 && <div className="h-px bg-slate-200 dark:bg-slate-700 my-1" />}
              {folders.map((f: any) => {
                const c = getFolderColor(f.id, folders);
                return (
                  <div key={f.id} className="w-full flex items-center gap-1 px-1 py-0.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800">
                    <button onClick={() => selectFolder(f.id)} className="flex-1 flex items-center gap-2 px-2 py-1.5 text-sm font-bold text-left min-w-0">
                      {f.isSecure ? <Lock className="w-3.5 h-3.5 shrink-0 text-slate-400" /> : <span className={`w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-slate-300 dark:ring-slate-600 ${c.activeBg}`} />}
                      <span className={`truncate ${c.text}`}>{f.name}</span>
                    </button>
                    {activeFolderId === f.id && <Check className="w-4 h-4 text-blue-500 shrink-0" />}
                    {!f.isSecure && folders.filter((x: any) => !x.isSecure).length >= 0 && !secureFolder && (
                      <button onClick={() => setSecureModal({ folder: f, mode: 'setup' })} title="보안폴더로 지정" className="p-1.5 text-slate-400 hover:text-blue-500 shrink-0"><ShieldCheck className="w-3.5 h-3.5" /></button>
                    )}
                    {f.isSecure && (
                      <button onClick={() => setSecureModal({ folder: f, mode: 'disable' })} title="보안폴더 해제" className="p-1.5 text-slate-400 hover:text-rose-500 shrink-0"><ShieldOff className="w-3.5 h-3.5" /></button>
                    )}
                    <button onClick={() => setFolderModal({ mode: 'rename', folder: f })} title="이름 변경" className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"><Pencil className="w-3.5 h-3.5" /></button>
                    <button onClick={() => removeFolder(f)} title="폴더 삭제" className="p-1.5 text-slate-400 hover:text-rose-500 shrink-0"><X className="w-3.5 h-3.5" /></button>
                  </div>
                );
              })}
              <div className="h-px bg-slate-200 dark:bg-slate-700 my-1" />
              <button onClick={() => setFolderModal({ mode: 'add' })} className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-bold text-blue-500 dark:text-blue-400"><FolderPlus className="w-4 h-4" /> 새 폴더</button>
            </div>
          </>
        )}
      </div>

      <button onClick={() => setLayoutMode((m) => (m === 'card' ? 'title' : 'card'))} title={layoutMode === 'card' ? '제목 목록으로 보기' : '카드형으로 보기'} className="px-2 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/50 shrink-0 text-slate-500">
        {layoutMode === 'card' ? <List className="w-5 h-5" /> : <LayoutGrid className="w-5 h-5" />}
      </button>
    </div>

    {/* 실제로 만들어져 있는 폴더만 이름이 있는 색깔버튼으로 보여줘서 탭 한 번으로 그 폴더만 보기(할일탭과 동일한 형식) */}
    {folders.length > 0 && (
      <div className="flex items-center justify-end gap-1.5 overflow-x-auto px-1 pb-0.5">
        {folders.map((f: any) => {
          const c = getFolderColor(f.id, folders);
          const active = activeFolderId === f.id;
          return (
            <button
              key={f.id}
              onClick={() => selectFolder(active ? 'all' : f.id)}
              title={f.name}
              className={`shrink-0 px-2.5 py-1 rounded-lg transition text-xs font-bold truncate max-w-[6rem] ${active ? `${c.activeBg} text-white` : `${c.bg} ${c.text}`}`}
            >
              {f.isSecure ? '🔒 ' : ''}{f.name}
            </button>
          );
        })}
        <button
          onClick={() => selectFolder('all')}
          title="전체"
          className={`shrink-0 px-2.5 py-1 rounded-lg transition text-xs font-bold ${activeFolderId === 'all' ? 'bg-slate-500 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'}`}
        >
          전체
        </button>
      </div>
    )}

    {isViewingLockedSecure ? (
      <div className="text-center text-slate-500 py-16 text-sm flex flex-col items-center gap-2">
        <Lock className="w-8 h-8 text-slate-300 dark:text-slate-700" />
        <span>보안폴더예요. 잠금을 해제해야 볼 수 있어요.</span>
        <button onClick={() => setSecureModal({ folder: secureFolder, mode: 'unlock' })} className="mt-2 px-4 py-2 bg-blue-600 text-white rounded-xl text-sm font-bold">잠금 해제</button>
      </div>
    ) : <>
      {activeNotes.length === 0 && <div className="text-center text-slate-500 py-16 text-sm">{secureQuery ? '검색 결과가 없어요.' : activeFolderId === 'all' ? '작성된 메모가 없어요.' : '이 폴더에는 메모가 없어요.'}</div>}

      {layoutMode === 'card' ? (
        <div className="columns-2 gap-2 sm:gap-3 [column-fill:_balance]">
          {activeNotes.map((note: any) => {
            const folderColor = note.folderId ? getFolderColor(note.folderId, folders) : null;
            const titleMatchCount = secureMatchCount(String(note.title || ''), secureQuery);
            const contentMatchCount = secureMatchCount(String(note.content || ''), secureQuery);
            const contentMatchIndex = Math.min(secureMatchIndexes[note.id] ?? 0, Math.max(0, contentMatchCount - 1));
            const searchMatchTitle = secureQuery && titleMatchCount > 0;
            const searchMatchContent = secureQuery && contentMatchCount > 0;
            const isSecureNote = !!secureFolder && note.folderId === secureFolder.id;
            const iconColorClass = folderColor ? folderColor.text : 'text-amber-500 dark:text-amber-400';
            return (
              <div key={note.id} onClick={() => onEditNote?.(note, 'content')} className="break-inside-avoid mb-2 sm:mb-3 group relative bg-white dark:bg-slate-800/30 p-3 sm:p-4 rounded-xl border border-slate-200 dark:border-slate-700/30 shadow-sm dark:shadow-none hover:border-blue-500/50 transition cursor-pointer">
                <div className="flex items-start justify-between gap-2 mb-1.5">
                  <h4 onClick={(e) => { e.stopPropagation(); onEditNote?.(note, 'title'); }} className="font-bold text-lg truncate flex items-center gap-1.5 text-slate-900 dark:text-white min-w-0 cursor-text"><StickyNote className={`w-4 h-4 shrink-0 ${iconColorClass}`} /><span className="truncate">{searchMatchTitle ? <SearchHighlightedText text={note.title || ''} query={secureQuery} matchRefs={secureMatchRefs} matchKeyPrefix={`${note.id}:title`} /> : note.title}</span></h4>
                  <div className="flex items-center gap-1 shrink-0">
                    {!isSecureNote && <button title={note.showToday ? '오늘 탭에서 숨기기' : '오늘 탭에 표시'} onClick={(e) => { e.stopPropagation(); toggleStar(note); }} className={`p-1 ${note.showToday ? 'text-amber-400' : 'text-slate-400 dark:text-slate-600 hover:text-amber-400'}`}><Star className="w-3.5 h-3.5" fill={note.showToday ? 'currentColor' : 'none'} /></button>}
                    <button title="보관함으로 이동" onClick={(e) => { e.stopPropagation(); remove(note.id); }} className="text-slate-400 dark:text-slate-600 hover:text-rose-500 transition"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                </div>
                <div className="text-base text-slate-600 dark:text-slate-400 leading-relaxed min-w-0">
                  {(() => {
                    const contentLines = (note.content || '').split('\n');
                    const isLong = contentLines.length > 15;
                    const isExpanded = expandedCardIds.has(note.id);
                    const shown = secureQuery ? note.content : (isLong && !isExpanded ? contentLines.slice(0, 15).join('\n') : note.content);
                    return (
                      <>
                        {secureQuery && searchMatchContent ? (
                          <SecureSearchContent
                            content={shown}
                            format={note.format}
                            query={secureQuery}
                            noteId={note.id}
                            activeMatchIndex={contentMatchIndex}
                            matchRefs={secureMatchRefs}
                            onToggleLine={(idx) => toggleLine(note, idx)}
                            snippetOnly
                          />
                        ) : (
                          <NoteContent content={shown} format={note.format} onToggleLine={(idx) => toggleLine(note, idx)} onLineClick={(idx: number, charOffset?: number) => onEditNote?.(note, 'content', idx, charOffset)} />
                        )}
                        {secureQuery && contentMatchCount > 1 && (
                          <SecureMatchNav index={contentMatchIndex} count={contentMatchCount} onMove={(d) => moveSecureNoteMatch(note.id, contentMatchCount, d)} />
                        )}
                        {isLong && (
                          <button
                            onClick={(e) => { e.stopPropagation(); toggleCardExpanded(note.id); }}
                            className="mt-1 text-xs font-bold text-blue-500 dark:text-blue-400"
                          >
                            {isExpanded ? '접기' : `더 보기 (${contentLines.length - 15}줄 더)`}
                          </button>
                        )}
                      </>
                    );
                  })()}
                </div>
                <div className="flex items-center justify-between gap-2 mt-2">
                  {note.updatedAt && <p className="text-[10px] text-slate-400 dark:text-slate-600 shrink-0">{format(note.updatedAt, 'M월 d일 HH:mm', { locale: ko })}</p>}
                  {folders.length > 0 && (() => { const fc = note.folderId ? getFolderColor(note.folderId, folders) : null; return (
                    <button
                      onClick={(e) => { e.stopPropagation(); openNoteFolderPicker(note, e); }}
                      className="flex items-center gap-1 shrink-0 max-w-[7rem]"
                      title="폴더 선택"
                    >
                      <Folder className={`w-3.5 h-3.5 shrink-0 ${fc ? fc.text : 'text-slate-400 dark:text-slate-600'}`} />
                      <span className={`text-xs font-bold truncate ${fc ? fc.text : 'text-slate-400 dark:text-slate-600'}`}>{folders.find((f: any) => f.id === note.folderId)?.name || '미분류'}</span>
                    </button>
                  ); })()}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700/40 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-transparent">
          {activeNotes.map((note: any) => {
            const folderColor = note.folderId ? getFolderColor(note.folderId, folders) : null;
            const iconColorClass = folderColor ? folderColor.text : 'text-amber-500 dark:text-amber-400';
            const titleMatchCount = secureMatchCount(String(note.title || ''), secureQuery);
            const contentMatchCount = secureMatchCount(String(note.content || ''), secureQuery);
            return (
              <div key={note.id}>
              <div onClick={() => setViewingNote(note)} className="w-full flex items-center gap-2 px-4 py-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/30 text-left">
                <StickyNote className={`w-4 h-4 shrink-0 ${iconColorClass}`} />
                <span className="flex-1 min-w-0 font-bold text-base truncate text-slate-900 dark:text-white">{secureQuery && titleMatchCount > 0 ? <SearchHighlightedText text={note.title || ''} query={secureQuery} matchRefs={secureMatchRefs} matchKeyPrefix={`${note.id}:title`} /> : note.title}</span>
                {note.showToday && <Star className="w-3.5 h-3.5 text-amber-400 shrink-0" fill="currentColor" />}
                <button title="보관함으로 이동" onClick={(e) => { e.stopPropagation(); remove(note.id); }} className="text-slate-400 dark:text-slate-600 hover:text-rose-500 shrink-0"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
                {/* 보안검색 중이고 본문에서 검색어가 잡히면, 제목만 보이는 목록에서도 앞뒤 3줄씩(총 7줄) 미리보기 + 강조 + 이전/다음 이동을 보여준다 */}
                {secureQuery && contentMatchCount > 0 && (
                  <div className="px-4 pb-3 -mt-1 text-base text-slate-600 dark:text-slate-400 leading-relaxed min-w-0">
                    <SecureSearchContent
                      content={note.content || ''}
                      format={note.format}
                      query={secureQuery}
                      noteId={note.id}
                      activeMatchIndex={Math.min(secureMatchIndexes[note.id] ?? 0, contentMatchCount - 1)}
                      matchRefs={secureMatchRefs}
                      onToggleLine={(idx) => toggleLine(note, idx)}
                      snippetOnly
                    />
                    {contentMatchCount > 1 && (
                      <SecureMatchNav index={Math.min(secureMatchIndexes[note.id] ?? 0, contentMatchCount - 1)} count={contentMatchCount} onMove={(d) => moveSecureNoteMatch(note.id, contentMatchCount, d)} />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>}

    <section className="rounded-2xl border border-slate-200 dark:border-slate-700/40 overflow-hidden">
      <button onClick={() => setShowTrash(!showTrash)} className="w-full flex items-center justify-between px-4 py-3 bg-slate-100 dark:bg-slate-800/40 text-sm font-bold text-slate-700 dark:text-slate-200">
        <span className="flex items-center gap-2"><Archive className="w-4 h-4 text-slate-500 dark:text-slate-400" /> 삭제된 메모 보관함 ({deletedNotes.length})</span>
        <span>{showTrash ? '접기' : '펼치기'}</span>
      </button>
      {showTrash && <div className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-transparent">
        {deletedNotes.length === 0 ? <div className="p-4 text-xs text-slate-500">보관된 메모가 없습니다.</div> : deletedNotes.map((note: any) => (
          <div key={note.id} className="flex items-center gap-3 px-4 py-3">
            <button onClick={() => setViewingDeletedNote(note)} className="flex-1 min-w-0 text-left">
              <p className="text-sm font-bold truncate text-slate-900 dark:text-white">{note.title}</p>
              <p className="text-[11px] text-slate-500 truncate">{note.content}</p>
            </button>
            <button onClick={() => restore(note.id)} title="복원" className="p-2 text-emerald-500 dark:text-emerald-400 hover:bg-emerald-500/10 rounded-lg shrink-0"><RotateCcw className="w-4 h-4" /></button>
            <button onClick={() => purge(note.id)} title="완전 삭제" className="p-2 text-rose-500 dark:text-rose-400 hover:bg-rose-500/10 rounded-lg shrink-0"><Trash2 className="w-4 h-4" /></button>
          </div>
        ))}
      </div>}
    </section>

    {viewingNote && <NoteViewModal note={viewingNote} editable onClose={() => setViewingNote(null)} onEdit={(n: any, focus?: 'title' | 'content', lineIndex?: number, charOffset?: number) => { setViewingNote(null); onEditNote?.(n, focus, lineIndex, charOffset); }} onToggleLine={toggleLine} />}
    {viewingDeletedNote && <NoteViewModal note={viewingDeletedNote} editable={false} onClose={() => setViewingDeletedNote(null)} />}
    {secureModal && <SecureFolderModal folder={secureModal.folder} mode={secureModal.mode} onClose={() => { if (secureModal?.mode === 'unlock') onSecureUnlockCancel?.(); setSecureModal(null); }} onSuccess={onSecureSuccess} onNotify={notify} />}
    {folderModal && <FolderModal folder={folderModal.mode === 'rename' ? folderModal.folder : null} onSave={saveFolderModal} onClose={() => setFolderModal(null)} />}
    {noteFolderPickerFor && noteFolderPickerAnchor && (
      <>
        <ModalBackCloseGuard onClose={() => setNoteFolderPickerFor(null)} />
        {/* 탭스루(tap-through) 방지: 위 폴더 배경과 동일한 이유 */}
        {/* onClick으로 닫음(pointerdown+preventDefault 방식은 되돌림, 위와 동일한 이유) */}
        <div className="fixed inset-0 z-40" onClick={() => setNoteFolderPickerFor(null)} onTouchStart={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()} />
        <div
          style={{ left: noteFolderPickerAnchor.left, width: 176, ...(noteFolderPickerAnchor.top !== undefined ? { top: noteFolderPickerAnchor.top } : { bottom: noteFolderPickerAnchor.bottom }) }}
          className="fixed z-50 max-h-72 overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-2 space-y-0.5"
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => { assignFolder(noteFolderPickerFor, null); setNoteFolderPickerFor(null); }}
            className={`w-full text-left px-2.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 ${!noteFolderPickerFor.folderId ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}`}
          >
            <span className="w-2.5 h-2.5 rounded-full bg-slate-400 shrink-0" />
            미분류
          </button>
          {folders.map((f: any) => {
            const fc = getFolderColor(f.id, folders);
            return (
              <button
                key={f.id}
                onClick={() => { assignFolder(noteFolderPickerFor, f.id); setNoteFolderPickerFor(null); }}
                className={`w-full text-left px-2.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 ${noteFolderPickerFor.folderId === f.id ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}`}
              >
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${fc.dot}`} />
                <span className="truncate">{f.name}{f.isSecure ? ' 🔒' : ''}</span>
              </button>
            );
          })}
        </div>
      </>
    )}
  </div>;
}
