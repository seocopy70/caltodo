'use client';

import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react';
import { auth, googleProvider } from '../lib/firebase';
import { api, getUnconfirmedWrites } from '../lib/api-client';
import { autoPriorityForDueDate } from '../lib/todoAutoColor';
import { signInWithPopup, onAuthStateChanged, signOut, User } from 'firebase/auth';
import Calendar from '../components/ui/calendar';
import HomeView from '../components/calendar/HomeView';
import TodoView from '../components/calendar/TodoView';
import NotesView from '../components/calendar/NotesView';
import GlobalSearch from '../components/calendar/GlobalSearch';
import ImportExportPanel from '../components/calendar/ImportExportPanel';
import EmailBackupPanel from '../components/calendar/EmailBackupPanel';
import DataManagementPanel from '../components/calendar/DataManagementPanel';
import AnniversaryModal from '../components/calendar/AnniversaryModal';
import TodoEventLinkSettingsModal from '../components/calendar/TodoEventLinkSettingsModal';
import TodoModal from '../components/calendar/TodoModal';
import EventModal from '../components/calendar/EventModal';
import NoteModal from '../components/calendar/NoteModal';
import VersionModal from '../components/calendar/VersionModal';
import HelpModal from '../components/calendar/HelpModal';
import { LogIn, Menu, Search, CalendarSearch, Lock } from 'lucide-react';
import { ModalBackCloseGuard, isAnyModalOpen } from '../lib/useModalBackClose';

// 앱을 다시 열었을 때 "빈 오늘탭 → 잠시 후 데이터로 채워짐"으로 깜빡이는 대신, 지난번에 불러온
// 데이터를 즉시 화면에 먼저 보여주고(약간 오래된 상태일 수 있음) 그 사이 서버에서 최신 데이터를
// 가져와 조용히 덮어쓴다. 로그인 계정별로 분리해서 저장.
const BOOTSTRAP_CACHE_PREFIX = 'cal2do-bootstrap-cache-';
const bootstrapCacheKey = (uid: string) => BOOTSTRAP_CACHE_PREFIX + uid;
// 마지막으로 로그인했던 계정의 uid. Firebase 인증 확인(비동기)이 끝나기 전에도 "아마 로그인 상태"로 보고
// 캐시 데이터로 화면을 먼저 그리기 위한 힌트일 뿐이며, 실제 인증 여부는 여전히 Firebase가 최종 결정한다.
const LAST_UID_KEY = 'cal2do-last-uid';
// 서버 렌더링 중에는 useLayoutEffect 경고가 나므로, 브라우저에서만 화면이 그려지기 전에 실행되게 한다.
const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
const parseDateInput = (value: string) => {
  if (!value) return null;
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  // 인증 확인이 끝나기 전에 캐시로 먼저 화면을 보여주는 중인지(값=그때 가정한 uid). null이면 기존처럼 스피너.
  const [optimisticUid, setOptimisticUid] = useState<string | null>(null);
  const optimisticUidRef = useRef<string | null>(null);
  const [view, setView] = useState<'today' | 'calendar' | 'todo' | 'notes'>('today');
  // 일정탭 전용: 좌우 스와이프가 지금 "월/주 이동"인지 "탭 이동"인지 — 위/아래로 스와이프할 때마다 토글됨
  const [calSwipeMode, setCalSwipeMode] = useState<'date' | 'tabs'>('date');
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [events, setEvents] = useState<any[]>([]);
  const [todos, setTodos] = useState<any[]>([]);
  const [notes, setNotes] = useState<any[]>([]);
  const [noteFolders, setNoteFolders] = useState<any[]>([]);
  const [todoFolders, setTodoFolders] = useState<any[]>([]);
  const [authError, setAuthError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [swipeModeHint, setSwipeModeHint] = useState<string | null>(null); // 일정탭 스와이프 모드 전환 안내(화면 중앙, 토스트보다 큼)
  const [isImportExportOpen, setIsImportExportOpen] = useState(false);
  const [isEmailBackupOpen, setIsEmailBackupOpen] = useState(false);
  const [isDataManagementOpen, setIsDataManagementOpen] = useState(false);
  const [isAnniversaryOpen, setIsAnniversaryOpen] = useState(false);
  const [isTodoLinkPrefOpen, setIsTodoLinkPrefOpen] = useState(false);
  const [isVersionOpen, setIsVersionOpen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [searchDate, setSearchDate] = useState(''); // 날짜검색 시작일(기간검색의 시작, 하루만 고르면 이 값만 채워짐)
  const [searchDateEnd, setSearchDateEnd] = useState(''); // 날짜검색 종료일(선택)
  const [dateSearchOpen, setDateSearchOpen] = useState(false); // 날짜검색 팝오버(시작/종료일 입력) 열림 여부
  // 날짜 입력값(yyyy-mm-dd)을 로컬 날짜로 바꾼 값 — 매 렌더마다 새 Date 객체가 만들어져 검색 결과가 불필요하게 다시 계산되지 않도록 메모
  const searchDateObj = useMemo(() => parseDateInput(searchDate), [searchDate]);
  const searchDateEndObj = useMemo(() => parseDateInput(searchDateEnd), [searchDateEnd]);
  // 잠금 해제된 보안폴더 안에 있을 때는 상단 검색창이 "보안검색"(그 폴더 메모만 검색) 역할을 한다.
  // NotesView가 알려주며(onSecureSearchModeChange), 모드가 바뀌면 이전 검색어는 비운다.
  const [secureSearchMode, setSecureSearchMode] = useState(false);
  const secureSearchModeRef = useRef(false);
  // 전체검색창의 "보안메모에서 검색" 바로가기로 들어온 경우, 잠금해제에 성공하는 순간 이 검색어를 보안검색창에 채운다.
  const pendingSecureQueryRef = useRef('');
  const [secureSearchRequest, setSecureSearchRequest] = useState<{ nonce: number } | null>(null);
  const handleSecureSearchMode = useCallback((active: boolean) => {
    if (secureSearchModeRef.current === active) return;
    secureSearchModeRef.current = active;
    setSecureSearchMode(active);
    setSearch(active ? pendingSecureQueryRef.current : ''); setSearchDate(''); setSearchDateEnd(''); setDateSearchOpen(false);
    pendingSecureQueryRef.current = '';
  }, []);
  const dateSearchPopoverRef = useRef<HTMLDivElement>(null);
  const [dateSearchPopoverHeight, setDateSearchPopoverHeight] = useState(0);
  // 팝오버가 열려있는 동안 검색결과(GlobalSearch)를 그 아래로 밀어내기 위해 실제 높이를 측정
  useEffect(() => {
    if (dateSearchOpen && dateSearchPopoverRef.current) setDateSearchPopoverHeight(dateSearchPopoverRef.current.offsetHeight);
  }, [dateSearchOpen]);
  const [editingTodo, setEditingTodo] = useState<any>(null);
  const [editingEvent, setEditingEvent] = useState<any>(null);
  const [editingNote, setEditingNote] = useState<any>(null);
  const [editingNoteFocus, setEditingNoteFocus] = useState<{ focus: 'title' | 'content'; lineIndex?: number; charOffset?: number } | null>(null);
  const [isNewNoteOpen, setIsNewNoteOpen] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swipeModeHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  const hscrollElRef = useRef<HTMLElement | null>(null);
  const vscrollElRef = useRef<HTMLElement | null>(null);
  const noTabCycleRef = useRef<boolean>(false);

  const notify = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ message, type });
    toastTimer.current = setTimeout(() => setToast(null), 2500);
  }, []);

  // 일정탭 스와이프 모드가 바뀔 때 화면 중앙에 크게 잠깐 보여주는 안내(하단 토스트보다 눈에 잘 띄게)
  const showSwipeModeHint = useCallback((message: string) => {
    if (swipeModeHintTimer.current) clearTimeout(swipeModeHintTimer.current);
    setSwipeModeHint(message);
    swipeModeHintTimer.current = setTimeout(() => setSwipeModeHint(null), 1200);
  }, []);

  // 방금 로컬에서 수정/삭제한 항목의 시각을 기록해둠(타입:id -> {at, removed?}) — 재조회(refreshData) 응답이
  // 그 수정보다 "먼저 시작된" 낡은 스냅샷일 수 있어서, 그런 응답으로 덮어쓸 때 방금 한 수정/삭제를
  // 도로 되돌리지 않기 위해 씀(체크박스를 눌러 완료 처리했는데 잠시 후 다시 나타났다가 사라지는 문제 등).
  // 컴포넌트 리렌더와 무관하게 최신 값을 즉시 읽고 써야 해서 state가 아니라 ref(Map)로 관리.
  const recentLocalWriteRef = useRef<Map<string, { at: number; removed?: boolean }>>(new Map());
  const markLocalWrite = (key: string, removed?: boolean) => recentLocalWriteRef.current.set(key, { at: Date.now(), removed });

  // 부트스트랩(전체 재조회) 결과를 그대로 덮어쓰면, "앱을 막 연 직후"처럼 마침 그 재조회가
  // 진행 중일 때 사용자가 뭔가를 새로 추가하거나(낙관적으로 화면엔 바로 보임)/체크·수정·삭제하면
  // 그 재조회 응답이 (그 조작 전 시점의 스냅샷이라 반영이 안 된 채로) 뒤늦게 도착해서 방금 한 조작을
  // 화면에서 되돌려버리는 문제가 있었음(실제 서버 저장 자체는 별개 요청이라 보통 잘 되어 있었지만,
  // 화면엔 안 보이거나 되돌아가서 "무시된 것"처럼 느껴짐).
  // - 아직 서버 응답(진짜 id)으로 확정 안 된 temp-* 항목은 그대로 살려서 같이 얹어줌.
  // - requestStartedAt(이 재조회를 시작한 시각) 이후에 로컬에서 수정한 항목은, 이 응답이 그보다
  //   오래된 스냅샷일 수 있으니 서버값 대신 지금 화면의 값을 그대로 유지.
  // - requestStartedAt 이후에 로컬에서 삭제한 항목은, 이 응답에 아직 남아있어도 무시(포함 안 함).
  // - (추가) 서버 반영이 아직 안 끝난(전송 중/대기 중) 쓰기이거나, 이 재조회가 진행되는 동안 서버 반영이 끝난 쓰기는
  //   이 응답이 그 쓰기보다 "먼저 읽은" 낡은 값일 수 있으므로 서버값 대신 화면의 값을 유지(삭제는 계속 제외).
  //   앱을 껐다 켠 뒤에도 못 보낸 저장이 기기에 남아 있으면 그 보호가 이어진다.
  // - (추가) 방금 서버 저장이 끝나 진짜 id를 받은 새 항목(requestStartedAt 이후 확정)이 이 응답엔 아직 없을 수 있으므로 화면에서 지우지 않음.
  const mergeBootstrapList = <T extends { id: string },>(prev: T[], serverList: T[], typePrefix: string, requestStartedAt: number): T[] => {
    const apiBase = typePrefix === 'event' ? '/api/events/' : typePrefix === 'todo' ? '/api/todos/' : '/api/notes/';
    const unconfirmed = getUnconfirmedWrites(requestStartedAt);
    const pendingTemp = prev.filter((x) => typeof x.id === 'string' && x.id.startsWith('temp-'));
    const prevById = new Map(prev.map((x) => [x.id, x]));
    const serverIds = new Set(serverList.map((x) => x.id));
    const merged = serverList
      .filter((x) => {
        const w = recentLocalWriteRef.current.get(`${typePrefix}:${x.id}`);
        if (w?.removed && w.at >= requestStartedAt) return false;
        return !unconfirmed.del.has(apiBase + x.id);
      })
      .map((x) => {
        const w = recentLocalWriteRef.current.get(`${typePrefix}:${x.id}`);
        const keepLocal = (w && !w.removed && w.at >= requestStartedAt) || unconfirmed.put.has(apiBase + x.id);
        if (keepLocal) {
          const local = prevById.get(x.id);
          if (local) return local;
        }
        return x;
      });
    const createdSinceStart = prev.filter((x) => {
      if (serverIds.has(x.id) || (typeof x.id === 'string' && x.id.startsWith('temp-'))) return false;
      const w = recentLocalWriteRef.current.get(`${typePrefix}:${x.id}`);
      return !!w && !w.removed && w.at >= requestStartedAt;
    });
    return [...pendingTemp, ...createdSinceStart, ...merged];
  };

  const applyBootstrapResult = useCallback((res: any, requestStartedAt: number = 0) => {
    setEvents((prev) => mergeBootstrapList(prev, res.events.map((e: any) => ({ ...e, start: new Date(e.start), end: new Date(e.end), endDate: e.endDate ? new Date(e.endDate) : null, updatedAt: new Date(e.updatedAt) })), 'event', requestStartedAt));
    setTodos((prev) => mergeBootstrapList(prev, res.todos.map((t: any) => ({ ...t, dueDate: t.dueDate ? new Date(t.dueDate) : null, completedAt: t.completedAt ? new Date(t.completedAt) : null, createdAt: new Date(t.createdAt) })), 'todo', requestStartedAt));
    setNotes((prev) => mergeBootstrapList(prev, res.notes.map((n: any) => ({ ...n, createdAt: new Date(n.createdAt), updatedAt: new Date(n.updatedAt), deletedAt: n.deletedAt ? new Date(n.deletedAt) : null })), 'note', requestStartedAt));
    setNoteFolders(res.noteFolders || []);
    setTodoFolders(res.todoFolders || []);
  }, []);

  // 앱을 열자마자(화면이 처음 그려지기 전에) 지난번 로그인 계정의 캐시가 있으면 그걸로 먼저 화면을 그린다.
  // 그동안 Firebase가 인증 상태를 확인하고, 결과가 나오면 아래 onAuthStateChanged에서 확정/정정한다.
  useIsoLayoutEffect(() => {
    try {
      const lastUid = localStorage.getItem(LAST_UID_KEY);
      if (!lastUid) return;
      const cached = localStorage.getItem(bootstrapCacheKey(lastUid));
      if (!cached) return;
      applyBootstrapResult(JSON.parse(cached));
      optimisticUidRef.current = lastUid;
      setOptimisticUid(lastUid);
    } catch (err) { console.error('캐시로 즉시 표시 실패(기존처럼 스피너 후 표시):', err); }
  }, [applyBootstrapResult]);

  useEffect(() => onAuthStateChanged(auth, (currentUser) => {
    const assumedUid = optimisticUidRef.current;
    if (currentUser) {
      try { localStorage.setItem(LAST_UID_KEY, currentUser.uid); } catch { /* 무시 */ }
      // 캐시를 먼저 그렸을 때 가정한 계정과 실제 로그인 계정이 다르면(계정 전환 등) 잘못 보여준 다른 계정의
      // 데이터를 완전히 비운 뒤 실제 계정의 캐시로 다시 채운다.
      if (assumedUid && assumedUid !== currentUser.uid) {
        setEvents([]); setTodos([]); setNotes([]); setNoteFolders([]); setTodoFolders([]);
      }
      // 아직 캐시를 못 그린 경우(첫 로그인/다른 계정)는 기존처럼 여기서 캐시부터 반영한다.
      if (assumedUid !== currentUser.uid) {
        try {
          const cached = localStorage.getItem(bootstrapCacheKey(currentUser.uid));
          if (cached) applyBootstrapResult(JSON.parse(cached));
        } catch (err) { console.error('캐시 데이터 불러오기 실패:', err); }
      }
    } else {
      // 로그아웃 상태로 확정: 힌트를 지우고, 혹시 미리 그려둔 데이터가 있으면 화면에서 비운다(로그인 화면으로 전환됨).
      try { localStorage.removeItem(LAST_UID_KEY); } catch { /* 무시 */ }
      if (assumedUid) { setEvents([]); setTodos([]); setNotes([]); setNoteFolders([]); setTodoFolders([]); }
    }
    optimisticUidRef.current = null;
    setOptimisticUid(null);
    setUser(currentUser);
    setLoading(false);
  }), [applyBootstrapResult]);

  // iOS Safari는 viewport의 maximum-scale과 touch-action을 무시하고 두 손가락 확대를 하므로, 전용 제스처 이벤트를 막는다
  // (다른 브라우저에서는 이 이벤트가 발생하지 않아 영향 없음). 터치 이벤트 자체는 그대로 전달되어 일정탭 핀치 감지는 동작.
  useEffect(() => {
    const block = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', block);
    document.addEventListener('gesturechange', block);
    return () => { document.removeEventListener('gesturestart', block); document.removeEventListener('gesturechange', block); };
  }, []);

  // 텍스트 입력창이 아닌 곳(할일/일정/메모 카드 등)을 길게 눌렀을 때 뜨는 네이티브 복사/공유 컨텍스트 메뉴 차단.
  // 입력창/textarea/contenteditable 안에서는 그대로 둬서 붙여넣기·선택은 정상 동작하게 함.
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"]')) return;
      e.preventDefault();
    };
    document.addEventListener('contextmenu', handler);
    return () => document.removeEventListener('contextmenu', handler);
  }, []);

  // 뒤로가기를 눌렀을 때 곧바로 앱이 꺼지지 않도록, 앱을 시작할 때 딱 한 번만 히스토리에
  // 여분 항목을 하나 쌓아둔다. 재시도/재무장/확인창 같은 추가 로직은 전혀 없음 - 그런 걸
  // 넣을수록 다른 모달들의 뒤로가기 처리(useModalBackClose)와 얽혀서 예상 못한 순간에
  // 화면이 초기화되는 문제가 반복됐기 때문에, 이번엔 최대한 단순하게 이것만 한다.
  // (그래서 실수로 뒤로가기 한 번 누른 건 막아주지만, 연달아 여러 번 누르면 결국 종료된다.)
  useEffect(() => {
    window.history.pushState(null, '');
  }, []);


  const refreshData = useCallback(async () => {
    if (!auth.currentUser) return;
    // 이 재조회를 "시작한" 시각 — 응답이 도착했을 때, 그 사이에 로컬에서 생긴 수정/삭제를
    // 이 응답(그보다 오래된 스냅샷)으로 되돌리지 않기 위한 기준시각으로 씀.
    const requestStartedAt = Date.now();
    try {
      const res = await api.bootstrap();
      applyBootstrapResult(res, requestStartedAt);
      // 다음 실행 때 즉시 보여줄 수 있도록 원본(문자열 날짜 그대로) 응답을 캐시해둠.
      try { localStorage.setItem(bootstrapCacheKey(auth.currentUser.uid), JSON.stringify(res)); }
      catch (err) { console.error('캐시 저장 실패(용량 초과 등, 무시하고 계속):', err); }
    } catch (err) { console.error('데이터 조회 실패:', err); }
  }, [applyBootstrapResult]);

  // 서버 응답을 기다리지 않고도 다음 실행에서 그대로 이어갈 수 있도록 현재 화면 상태를 로컬 캐시에 저장한다.
  // 서버 캐시와 달리 이 캐시는 사용자의 로컬 수정/생성까지 포함한다. 날짜 객체는 JSON으로 저장되고,
  // 앱 시작 시 applyBootstrapResult가 다시 Date로 복원한다.
  useEffect(() => {
    if (!user) return;
    try {
      const snapshot = {
        events,
        todos,
        notes,
        noteFolders,
        todoFolders,
      };
      localStorage.setItem(bootstrapCacheKey(user.uid), JSON.stringify(snapshot));
    } catch (err) {
      console.error('로컬 데이터 캐시 저장 실패:', err);
    }
  }, [user, events, todos, notes, noteFolders, todoFolders]);

  // 오프라인에서 쌓아둔 변경사항이 온라인 복귀 후 서버에 반영되면 임시 항목을 버리고
  // 서버의 실제 ID/최종 상태를 다시 받아온다. 이렇게 하면 새로고침해도 살아 있던 temp-*가
  // 서버의 실제 항목과 중복으로 남지 않는다.
  useEffect(() => {
    const handleSyncComplete = () => {
      // 아직 서버에 확정되지 않은(전송 중/대기 중) 새 항목의 임시 항목은 남기고, 서버에 반영이 끝난 것만 정리한다.
      const stillPending = getUnconfirmedWrites(0).pendingTempIds;
      const dropSynced = (x: any) => !String(x.id).startsWith('temp-') || stillPending.has(x.id);
      setEvents((prev) => prev.filter(dropSynced));
      setTodos((prev) => prev.filter(dropSynced));
      setNotes((prev) => prev.filter(dropSynced));
      window.setTimeout(() => { void refreshData(); }, 0);
    };
    window.addEventListener('cal2do-offline-sync-complete', handleSyncComplete);
    return () => window.removeEventListener('cal2do-offline-sync-complete', handleSyncComplete);
  }, [refreshData]);

  // 낙관적 로컬 업데이트: 서버 응답을 기다리지 않고 화면에 즉시 반영해 체감 반응속도를 높임
  const patchTodoLocal = useCallback((id: string, patch: any) => { markLocalWrite(`todo:${id}`); setTodos((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t))); }, []);
  const removeTodoLocal = useCallback((id: string) => { markLocalWrite(`todo:${id}`, true); setTodos((prev) => prev.filter((t) => t.id !== id)); }, []);
  const patchNoteLocal = useCallback((id: string, patch: any) => { markLocalWrite(`note:${id}`); setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, ...patch } : n))); }, []);
  // 새로 만드는 항목은 서버 응답(진짜 id)이 오기 전까지 임시 id로 화면에 바로 보이게 한다.
  // 이제 네트워크가 끊겨도 임시 항목을 삭제하지 않고 로컬 캐시에 남겨두며, 온라인 복귀 후
  // 서버 동기화가 끝나면 refreshData가 실제 서버 항목으로 교체한다.
  const addTodoLocal = useCallback((todo: any) => setTodos((prev) => [todo, ...prev]), []);
  const reconcileTodoLocal = useCallback((tempId: string, realId: string) => { markLocalWrite(`todo:${realId}`); setTodos((prev) => prev.map((t) => (t.id === tempId ? { ...t, id: realId } : t))); }, []);
  const rollbackTodoLocal = useCallback((id: string) => setTodos((prev) => prev.filter((t) => t.id !== id)), []);
  const addNoteLocal = useCallback((note: any) => setNotes((prev) => [note, ...prev]), []);
  const reconcileNoteLocal = useCallback((tempId: string, realId: string) => { markLocalWrite(`note:${realId}`); setNotes((prev) => prev.map((n) => (n.id === tempId ? { ...n, id: realId } : n))); }, []);
  // 위 addNoteLocal로 낙관적으로 추가했다가 서버 저장이 실패했을 때만 쓰는 되돌리기용(휴지통 이동과는 다름)
  const rollbackNoteLocal = useCallback((id: string) => setNotes((prev) => prev.filter((n) => n.id !== id)), []);
  const addEventLocal = useCallback((event: any) => setEvents((prev) => [event, ...prev]), []);
  const patchEventLocal = useCallback((id: string, patch: any) => { markLocalWrite(`event:${id}`); setEvents((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e))); }, []);
  const removeEventLocal = useCallback((id: string) => { markLocalWrite(`event:${id}`, true); setEvents((prev) => prev.filter((e) => e.id !== id)); }, []);
  const reconcileEventLocal = useCallback((tempId: string, realId: string) => { markLocalWrite(`event:${realId}`); setEvents((prev) => prev.map((e) => (e.id === tempId ? { ...e, id: realId } : e))); }, []);
  // 날짜가 바뀐 뒤 처음 앱을 열었을 때, 날짜가 지정된 할일들의 색깔원을 "새 할일 만들 때와 동일한 규칙"으로
  // 다시 계산해줌(예: 어제는 여유였던 할일이 오늘 보니 5일 이내로 다가와서 급함으로 바뀌는 식).
  // 하루에 한 번만 하면 되므로 localStorage에 마지막으로 계산한 날짜를 남겨서 그 이후엔 건너뜀.
  useEffect(() => {
    if (!user || todos.length === 0) return;
    const todayStr = new Date().toDateString();
    let lastStr: string | null = null;
    try { lastStr = window.localStorage.getItem('cal2do-last-color-refresh'); } catch { /* 무시 */ }
    if (lastStr === todayStr) return;
    todos.forEach((t: any) => {
      if (t.completed || !t.dueDate) return;
      const newPriority = autoPriorityForDueDate(t.dueDate.toISOString());
      if (newPriority && newPriority !== t.priority) {
        patchTodoLocal(t.id, { priority: newPriority });
        api.todos.update(t.id, { priority: newPriority }).catch(() => { /* 실패해도 다음 백그라운드 재조회 때 다시 맞춰짐 */ });
      }
    });
    try { window.localStorage.setItem('cal2do-last-color-refresh', todayStr); } catch { /* 무시 */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todos, user]);

  // 백그라운드 자동 재조회: 다른 기기에서 바뀐 내용을 뒤늦게라도 반영하기 위한 용도라
  // 화면이 꺼져있거나(백그라운드 탭) 사용자가 뭔가 입력/수정 중일 때까지 굳이 자주 돌릴 필요는 없음.
  // 매번 이벤트/할일/메모(내용 포함) 전체를 다시 가져오는 무거운 호출이라, 주기를 늘리고
  // 화면이 보이지 않을 땐 건너뛰어서 불필요한 트래픽과 그로 인한 버벅임을 줄인다.
  useEffect(() => {
    if (!user) return;
    refreshData();
    const interval = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      refreshData();
    }, 120000);
    const handleVisibility = () => { if (document.visibilityState === 'visible') refreshData(); };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', handleVisibility); };
  }, [user, refreshData]);
  useEffect(() => { document.documentElement.classList.toggle('dark', isDarkMode); }, [isDarkMode]);
  // 일정탭을 벗어나면 스와이프 모드를 항상 기본값(월/주 이동)으로 되돌려서, 다음에 들어왔을 때 헷갈리지 않게 함
  useEffect(() => {
    if (view !== 'calendar') setCalSwipeMode('date');
  }, [view]);
  // 헤더(탭바+검색창) 실제 높이를 CSS 변수로 노출 — 모바일에서는 줄바꿈 때문에 헤더가 더 높아지므로,
  // 일정 목록 보기 등 하위 화면에서 자체 sticky 버튼줄을 "헤더 바로 아래"에 정확히 붙이려면 고정 px 값(top-14 등)으로는
  // 안 맞고, 실제 렌더된 높이를 매번 측정해야 함.
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const update = () => document.documentElement.style.setProperty('--app-header-h', `${el.offsetHeight}px`);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handleLogin = async () => {
    setAuthError(null);
    try { await signInWithPopup(auth, googleProvider); }
    catch (error: any) {
      if (error?.code === 'auth/popup-closed-by-user' || error?.code === 'auth/cancelled-popup-request') return;
      setAuthError(`${error.code || 'unknown'}: ${error.message || error}`);
    }
  };

  // Firebase 인증 확인 중에는 스피너를 띄우지 않고 앱 화면을 바로 그린다.
  // 이미 저장된 캐시가 있으면 캐시 데이터가 즉시 보이고, 캐시가 없는 첫 실행도 빈 화면을 잠깐 거치지 않고
  // 앱 UI 자체가 바로 뜬다. 인증 확인이 끝난 뒤에만 로그인 화면으로 전환한다.
  if (!loading && !user) return <div className="min-h-screen bg-[#0f172a] flex flex-col items-center justify-center p-6 text-center safe-top"><h1 className="text-5xl font-black mb-4 text-white tracking-tighter italic">Cal2do</h1><p className="text-slate-400 mb-10 max-w-xs">기기를 접거나 꺼도 데이터가 안전하게 보관됩니다.</p><button onClick={handleLogin} className="flex items-center gap-4 bg-white text-black px-10 py-5 rounded-2xl font-black shadow-2xl"><LogIn className="w-6 h-6"/> 구글로 시작하기</button>{authError && <p className="mt-6 max-w-xs text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3 break-words">로그인 실패: {authError}</p>}</div>;
  // 캐시로 먼저 그리는 짧은 구간(인증 확인 중)에는 user가 아직 null이라 일정 저장 버튼처럼 `!user`면 조용히 무시하는 곳이 있음 →
  // 하위 화면에는 "로그인 상태임"을 뜻하는 최소 객체를 대신 넘겨서 그 사이에 눌러도 정상 저장되게 한다(실제 요청은 api-client가 인증 확인을 기다림).
  const viewUser: any = user ?? { uid: optimisticUid || '' };

  const startSecureSearch = (q: string) => {
    pendingSecureQueryRef.current = q;
    setSearch(''); setSearchDate(''); setSearchDateEnd(''); setDateSearchOpen(false);
    setSecureSearchRequest({ nonce: Date.now() });
    setView('notes'); setMenuOpen(false); window.scrollTo(0, 0);
  };
  // 탭을 바꿀 때 이전 탭에서의 스크롤 위치가 남아있으면, 새 탭(특히 캘린더)의 "화면에 맞춰 높이 계산"
  // 로직이 잘못된 위치를 기준으로 계산해버려 레이아웃이 어긋나는 문제가 있었음 — 탭 전환 시 항상 맨 위로.
  const go = (next: typeof view) => { setView(next); setMenuOpen(false); window.scrollTo(0, 0); };
  // 메인메뉴 항목을 눌러 모달을 열 때, "메뉴 닫기"와 "모달 열기"를 같은 클릭에서 동시에(닫았다가
  // 다시 여는 방식으로) 처리하면 문제가 있었음: useModalBackClose는 "같은 렌더 배치 안에서 곧바로
  // 다른 모달이 열리는 경우"만 안전하게 처리하도록 설계돼 있는데, setTimeout(fn, 0)으로 모달 열기를
  // 다음 매크로태스크로 미루면 그 사이에 메뉴의 뒤로가기 정리 로직(마이크로태스크)이 먼저 실행되어
  // "새로 열릴 모달이 아직 없다"고 오판, 방금 push한 히스토리 항목을 지워버리는 history.back()을
  // 실제로 호출해버림 — 그 back()이 나중에 비동기로 도착시키는 popstate 이벤트가, 그 사이 새로
  // 열린 모달의 리스너에 잘못 전달되어 그 모달을 곧바로 닫아버리는 문제가 있었음(몇 번 눌러야
  // 겨우 열리는 것처럼 보였던 원인). 그래서 메뉴는 "닫았다가 다시 여는" 대신 모달이 완전히 닫힐
  // 때까지 그대로 열어둔 채(화면엔 모달이 덮어서 안 보임) 유지하고, 모달이 닫힐 때 메뉴도 같이
  // 닫는 방식으로 바꿈 — 이러면 "닫기+열기"가 아니라 "추가로 열기"가 되어 위 레이스 자체가 없어짐.
  const openFromMenu = (openFn: () => void) => { openFn(); };
  const closeMenuAnd = (closeFn: () => void) => { closeFn(); setMenuOpen(false); };
  // 목록 탭은 메인메뉴로 이동했으므로 탭바/스와이프 순환에서는 제외 (view 상태 자체는 유지)
  // 일정탭은 맨 뒤(메모탭 다음)로 옮김 — 월별보기에서 위아래로 살짝만 움직여도 탭이 훌쩍 넘어가버리는 문제 때문에,
  // 일정탭 안에서는 위아래 스와이프로 탭을 바로 넘기지 않고 "좌우 스와이프의 의미(월/주 이동 ↔ 탭 이동)"만 토글하도록 바꿈
  const tabs: Array<[typeof view, string]> = [['today', '오늘'], ['todo', '할일'], ['notes', '메모'], ['calendar', '일정']];
  const activeNotes = notes.filter((n: any) => !n.deletedAt);
  // 수정할 때마다(체크박스 토글 등으로 updatedAt이 바뀔 때마다) 카드 위치가 요동치지 않도록,
  // 오늘 탭에서는 항상 생성순으로 고정 정렬한다 (activeNotes는 updatedAt 내림차순이라 그대로 쓰면 안 됨).
  const todayNotes = [...activeNotes].filter((n: any) => n.showToday).sort((a: any, b: any) => (a.createdAt?.getTime() || 0) - (b.createdAt?.getTime() || 0));
  const anyOverlayOpen = menuOpen || dateSearchOpen || isImportExportOpen || isEmailBackupOpen || isDataManagementOpen || isVersionOpen || isHelpOpen || !!editingEvent || !!editingTodo || !!editingNote || isNewNoteOpen || !!search.trim() || !!searchDate;

  const MIN_SWIPE_PX = 60; // 손가락이 살짝 삐끗한 정도(탭 중 미세한 흔들림)까지 스와이프로 오인하지 않도록 최소 이동거리
  // 탭 순서상 direction만큼 옮기고, 새 탭 진입 시 레이아웃이 어긋나지 않도록 항상 맨 위로 스크롤
  const cycleTab = (direction: 1 | -1) => {
    const idx = tabs.findIndex(([key]) => key === view);
    if (idx === -1) return;
    const nextIdx = (idx + direction + tabs.length) % tabs.length;
    setView(tabs[nextIdx][0]);
    window.scrollTo(0, 0);
  };
  // 세로 스크롤 가능한 영역(주별보기 시간표 등, data-vscroll)이 있으면 그 영역이 이미 스와이프 방향 끝(맨 위/맨 아래)에
  // 닿아있을 때만 true. 명시적인 스크롤 영역을 못 찾았으면(월별보기처럼 화면 안에 다 들어오는 경우) 페이지 자체의
  // 스크롤 위치로 판단 — 어차피 스크롤할 게 없으면 위/아래 어느 쪽으로도 항상 "끝"이라 바로 탭 전환이 허용됨.
  const isVerticalScrollAtEdge = (vgrid: HTMLElement | null, deltaY: number) => {
    const el: { scrollTop: number; clientHeight: number; scrollHeight: number } =
      vgrid || (document.scrollingElement as HTMLElement) || document.documentElement;
    const atBottomEdge = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    const atTopEdge = el.scrollTop <= 1;
    return deltaY < 0 ? atBottomEdge : atTopEdge;
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    // 두 번째 손가락이 닿으면(핀치) 스와이프 판정을 취소 — 벌리기/좁히기 중에 탭이 넘어가지 않게 함
    if (e.touches.length > 1) { touchStartX.current = null; touchStartY.current = null; return; }
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
    // 일정표(월/주별보기) 영역 안이면 해당 스크롤 요소를 기억해뒀다가, 끝에 도달한 상태에서
    // 그 방향으로 더 밀었을 때만 탭 순환으로 이어지도록 함(가로: 다른 탭, 세로: 일정탭 전용)
    hscrollElRef.current = (e.target as HTMLElement).closest('[data-hscroll]') as HTMLElement | null;
    vscrollElRef.current = (e.target as HTMLElement).closest('[data-vscroll]') as HTMLElement | null;
    // 일정탭 "넓게보기" 상태에서는 끝까지 밀어도 탭 순환(가로/세로 모두)으로 이어지면 안 되므로 아예 별도로 표시
    noTabCycleRef.current = !!(e.target as HTMLElement).closest('[data-no-tab-cycle]');
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    // 입력창/수정창 등 모달이 하나라도 열려있으면(useModalBackClose로 추적) 그 안에서의 스크롤이
    // 탭 순환으로 이어지지 않도록 함 — 이전에는 개별 상태(anyOverlayOpen)만 확인해서 놓치는 모달이 있었음
    if (touchStartX.current === null || touchStartY.current === null || anyOverlayOpen || isAnyModalOpen()) {
      touchStartX.current = null; touchStartY.current = null; noTabCycleRef.current = false; hscrollElRef.current = null; vscrollElRef.current = null;
      return;
    }
    const deltaX = e.changedTouches[0].clientX - touchStartX.current;
    const deltaY = e.changedTouches[0].clientY - touchStartY.current;
    touchStartX.current = null;
    touchStartY.current = null;
    const blockedByNoTabCycle = noTabCycleRef.current;
    noTabCycleRef.current = false;
    const grid = hscrollElRef.current;
    hscrollElRef.current = null;
    const vgrid = vscrollElRef.current;
    vscrollElRef.current = null;
    if (blockedByNoTabCycle) return;

    // 위/아래로 크게 움직인 쪽이 뚜렷할 때만(1.5배 이상) 세로 스와이프로 인정, 반대도 마찬가지
    const isHorizontalDominant = Math.abs(deltaX) >= Math.abs(deltaY) * 1.5;
    const isVerticalDominant = Math.abs(deltaY) >= Math.abs(deltaX) * 1.5;

    if (view === 'calendar') {
      // 일정탭: 세로 스와이프는 "좌우 스와이프가 지금 뭘 하는지"를 토글하고,
      // 가로 스와이프는 그 순간의 모드에 따라 월/주 이동(date) 또는 탭 이동(tabs)으로 동작함.
      // 월별보기는 화면 안에 다 들어오게 만들어서 스크롤할 여지가 거의 없다 보니, 예전처럼 세로 스와이프로
      // 곧장 다른 탭(오늘/할일/메모)까지 넘겨버리면 살짝만 움직여도 화면이 훌쩍 바뀌는 문제가 있었음.
      // "모드만 바꾸는" 정도로 낮춰서, 실수로 건드려도 다시 위아래로 한 번 더 밀면 바로 원래대로 돌아옴.
      if (isVerticalDominant) {
        if (Math.abs(deltaY) < MIN_SWIPE_PX) return;
        if (!isVerticalScrollAtEdge(vgrid, deltaY)) return; // 시간표가 아직 스크롤할 여지가 있으면 그 스크롤만
        const nextMode = calSwipeMode === 'date' ? 'tabs' : 'date';
        setCalSwipeMode(nextMode);
        showSwipeModeHint(nextMode === 'tabs' ? '좌우로 밀면 탭간 이동' : '좌우로 밀면 월(주) 이동');
        return;
      }
      if (isHorizontalDominant) {
        if (calSwipeMode !== 'tabs') return; // date 모드에서는 Calendar 컴포넌트가 자체적으로 월/주를 이동시킴
        if (Math.abs(deltaX) < MIN_SWIPE_PX) return;
        cycleTab(deltaX < 0 ? 1 : -1);
      }
      return;
    }

    // 그 외 탭(오늘/할일/메모): 기존처럼 가로 스와이프만 탭 전환
    if (!isHorizontalDominant) return;
    if (grid) {
      // 왼쪽으로 밀 때(다음 탭 방향)는 그리드가 이미 오른쪽 끝까지 스크롤된 상태여야 하고,
      // 오른쪽으로 밀 때(이전 탭 방향)는 이미 왼쪽 끝(scrollLeft 0)이어야 함
      const atRightEdge = grid.scrollLeft + grid.clientWidth >= grid.scrollWidth - 1;
      const atLeftEdge = grid.scrollLeft <= 1;
      const atRelevantEdge = deltaX < 0 ? atRightEdge : atLeftEdge;
      if (!atRelevantEdge) return; // 아직 스크롤할 여지가 있으면 탭 순환은 무시하고 그리드 스크롤만
    }
    if (Math.abs(deltaX) < MIN_SWIPE_PX) return;
    // 왼쪽으로 밀면 다음 탭, 오른쪽으로 밀면 이전 탭
    cycleTab(deltaX < 0 ? 1 : -1);
  };

  return <div onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd} className="min-h-screen bg-slate-50 dark:bg-[#0f172a] text-slate-900 dark:text-slate-100">
    <header ref={headerRef} className="sticky top-0 z-40 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0f172a]/95 backdrop-blur">
      <div className="relative max-w-7xl mx-auto px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-1.5">
        <div className="flex items-center gap-1.5">
          <button onClick={() => setMenuOpen((v) => !v)} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0" aria-label="메뉴"><Menu className="w-5 h-5" /></button>
          <div className="font-black tracking-tight mr-1 hidden sm:block">Cal2do</div>
          <nav className="flex items-center gap-0.5 overflow-x-auto flex-1 no-scrollbar">{tabs.map(([key, label]) => <button key={key} onClick={() => go(key)} className={`px-2.5 py-1.5 rounded-lg text-base font-semibold whitespace-nowrap ${view === key ? 'bg-blue-600 text-white' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>{label}</button>)}</nav>
        </div>
        <div className="flex items-center gap-1.5 sm:ml-auto shrink-0">
        {/* 보안메모 검색 버튼: 어느 탭에서든 보임(보안폴더가 있을 때). 누르면 보안폴더 잠금해제(PIN/지문) 후 보안검색 */}
        {noteFolders.some((f: any) => f.isSecure) && (
          <button
            type="button"
            aria-label="보안메모 검색"
            title="보안메모 검색"
            onClick={() => { if (!secureSearchMode) startSecureSearch(search.trim()); }}
            className={`relative shrink-0 p-2.5 rounded-lg transition ${secureSearchMode ? 'bg-rose-500/20' : 'bg-rose-500/10 hover:bg-rose-500/20'} text-rose-500`}
          >
            <Search className="w-5 h-5" />
            <Lock className="absolute right-1 bottom-1 w-2.5 h-2.5 fill-current" />
          </button>
        )}
        <div className="relative w-[15.5rem] sm:w-[15.5rem] md:w-[21rem]">
          <div className="relative">
            <Search className="absolute left-2.5 top-3 w-4 h-4 text-slate-400"/>
            {/* 잠금 해제된 보안폴더 안에서는 이 검색창이 보안검색(그 폴더 메모만 대상) — 돋보기 옆에 표시 */}
            {secureSearchMode && <span className="absolute left-8 top-1/2 -translate-y-1/2 text-[13px] font-bold text-amber-500 dark:text-amber-400 whitespace-nowrap pointer-events-none">보안검색</span>}
            <input
              value={search}
              onChange={(e) => {
                const v = e.target.value;
                setSearch(v);
                if (secureSearchMode) return;
                // 검색어를 입력하기 시작하면 날짜검색은 해제하고, 열려 있던 날짜검색 팝업도 닫는다.
                if (v.trim()) { setSearchDate(''); setSearchDateEnd(''); setDateSearchOpen(false); }
              }}
              placeholder={secureSearchMode ? '' : '검색'}
              className={`w-full ${secureSearchMode ? 'pl-[5.6rem] pr-3' : 'pl-8 pr-[5.4rem]'} py-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 outline-none text-base`}
            />
            {!secureSearchMode && (
              <button
                type="button"
                onClick={() => setDateSearchOpen((v) => !v)}
                title="날짜(기간)로 전체 기록 보기"
                className={`absolute right-1 top-1 bottom-1 px-2 rounded-md transition flex items-center gap-1 ${searchDate ? 'text-blue-500 bg-blue-500/10' : 'text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'}`}
              >
                <span className="text-[13px] font-bold whitespace-nowrap">날짜검색</span>
                <CalendarSearch className="w-4 h-4 shrink-0" />
              </button>
            )}
          </div>
          {dateSearchOpen && !secureSearchMode && <>
            <ModalBackCloseGuard onClose={() => setDateSearchOpen(false)} />
            {/* 메인메뉴와 동일한 원인(화면 전체를 덮는 배경 + onClick 방식은, 배경이 사라진 직후
                브라우저가 뒤늦게 쏘는 합성 클릭이 그 아래(할일/메모/일정 항목)까지 뚫고 들어가
                수정창을 열어버리는 탭스루 문제가 있었음)이라 같은 방식으로 고침: 화면 전체를 덮는
                배경은 없애고, 본문 영역(main) 쪽 배경만 아래에 별도로 둠(구조적으로 항상 본문
                항목보다 위에 있어 탭스루 자체가 발생하지 않음). 이 배경은 헤더(z-40)보다 아래(z-[35])에 있어야
                헤더 밖으로 튀어나온 이 팝오버가 가려져 눌리지 않는 일이 없음. */}
            <div ref={dateSearchPopoverRef} className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 z-[80] w-[min(19rem,calc(100vw-1.5rem))] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-3 space-y-2">
              <div className="text-sm font-bold text-slate-500 dark:text-slate-400 mb-1">날짜(기간)로 전체 기록 보기</div>
              <div className="flex items-center gap-2">
                <label className="text-sm font-bold text-slate-500 dark:text-slate-400 w-9 shrink-0">시작</label>
                <input type="date" value={searchDate} onChange={(e) => setSearchDate(e.target.value)} className="flex-1 min-w-0 min-h-[2.5rem] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-sm outline-none [color-scheme:light] dark:[color-scheme:dark]" />
              </div>
              <div className="flex items-center gap-2">
                <label className="text-sm font-bold text-slate-500 dark:text-slate-400 w-9 shrink-0">종료</label>
                {/* 종료일은 선택 사항 — 비워두면 시작일 하루만 검색(기존과 동일) */}
                <input type="date" value={searchDateEnd} min={searchDate || undefined} onChange={(e) => setSearchDateEnd(e.target.value)} className="flex-1 min-w-0 min-h-[2.5rem] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-sm outline-none [color-scheme:light] dark:[color-scheme:dark]" />
              </div>
              <div className="flex items-center justify-between pt-1">
                <button type="button" onClick={() => { setSearchDate(''); setSearchDateEnd(''); }} className="text-xs font-bold text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">초기화</button>
                <button type="button" disabled={!searchDate} onClick={() => { setSearch(''); setDateSearchOpen(false); }} className="text-xs font-bold px-3 py-1.5 rounded-lg bg-blue-600 text-white disabled:opacity-40 disabled:cursor-not-allowed">검색</button>
              </div>
            </div>
          </>}
        </div>
        {/* 검색결과창은 검색창(좁음)이 아니라 헤더 줄 전체를 기준으로 가운데에 붙인다 — 폭이 화면보다 좁게 제한되므로
            어떤 화면 폭에서도 좌우로 화면을 벗어나지 않고, 예전처럼 위치를 자바스크립트로 계산할 필요가 없다. */}
        {!secureSearchMode && (search.trim() || searchDate) && (
          <GlobalSearch
            query={search}
            date={searchDateObj}
            dateEnd={searchDateEndObj || searchDateObj}
            pushDownBy={dateSearchOpen ? dateSearchPopoverHeight + 6 : 0}
            events={events}
            todos={todos}
            notes={activeNotes}
            folders={noteFolders}
            onClose={() => { setSearch(''); setSearchDate(''); setSearchDateEnd(''); }}
            onEvent={(e: any) => { setSearch(''); setSearchDate(''); setSearchDateEnd(''); setEditingEvent(e); }}
            onTodo={(t: any) => { setSearch(''); setSearchDate(''); setSearchDateEnd(''); setEditingTodo(t); }}
            onNote={(n: any, matchType?: string, lineIndex?: number, charOffset?: number) => { setSearch(''); setSearchDate(''); setSearchDateEnd(''); setEditingNote(n); setEditingNoteFocus({ focus: matchType === 'content' ? 'content' : 'title', lineIndex, charOffset }); }}
            onRefresh={refreshData}
            onNotify={notify}
          />
        )}
      </div>
        </div>
    </header>
    {menuOpen && <>
      <ModalBackCloseGuard onClose={() => setMenuOpen(false)} />
      <div className="fixed top-14 left-2 z-50 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-2">
        <button onClick={() => openFromMenu(() => setIsImportExportOpen(true))} className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">가져오기 / 내보내기</button>
        <button onClick={() => openFromMenu(() => setIsEmailBackupOpen(true))} className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">이메일 백업</button>
        <div className="h-px bg-slate-200 dark:bg-slate-700 my-1" />
        <button onClick={() => openFromMenu(() => setIsDataManagementOpen(true))} className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">일정데이터 관리</button>
        <button onClick={() => openFromMenu(() => setIsAnniversaryOpen(true))} className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">기념일 관리</button>
        <button onClick={() => openFromMenu(() => setIsTodoLinkPrefOpen(true))} className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">할일-일정 연동 설정</button>
        <div className="h-px bg-slate-200 dark:bg-slate-700 my-1" />
        <button onClick={() => { setIsDarkMode(!isDarkMode); setMenuOpen(false); }} className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">{isDarkMode ? '밝은 모드' : '다크 모드'}</button>
        <button onClick={() => openFromMenu(() => setIsHelpOpen(true))} className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">도움말</button>
        <button onClick={() => openFromMenu(() => setIsVersionOpen(true))} className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">버전 정보</button>
        <div className="h-px bg-slate-200 dark:bg-slate-700 my-1" />
        <button onClick={() => signOut(auth)} className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">로그아웃</button>
      </div>
    </>}
    <main className="relative max-w-7xl mx-auto p-2.5 sm:p-4">
      {/* 메뉴가 열려있을 때, 본문 영역 전체를 덮어서 "탭하면 메뉴만 닫히고 그 아래 항목은 동작하지
          않게" 함(예전엔 화면 전체를 덮는 배경에 onClick만 걸어뒀는데, 탭 이후 브라우저가 뒤늦게
          한 번 더 쏘는 합성 클릭이 그 배경이 사라진 뒤 아래 항목까지 뚫고 들어가는 경우가 있었음).
          헤더(햄버거 버튼·검색·탭바)는 이 배경 범위 밖이라 평소처럼 그대로 눌림 — 탭을 누르면
          go()가 알아서 메뉴도 닫아주므로 "탭은 눌러서 이동" 요구사항도 자연히 충족됨. */}
      {(menuOpen || dateSearchOpen) && <div className="absolute inset-0 z-[35]" onClick={() => { setMenuOpen(false); setDateSearchOpen(false); }} />}
      {view === 'today' ? <HomeView events={events} todos={todos} notes={todayNotes} todoFolders={todoFolders} noteFolders={noteFolders} user={viewUser} onNotify={notify} onRefresh={refreshData} onPatchTodo={patchTodoLocal} onRemoveTodo={removeTodoLocal} onAddTodo={addTodoLocal} onReconcileTodo={reconcileTodoLocal} onPatchNote={patchNoteLocal} onAddNote={addNoteLocal} onReconcileNote={reconcileNoteLocal} onAddEvent={addEventLocal} onPatchEvent={patchEventLocal} onRemoveEvent={removeEventLocal} onReconcileEvent={reconcileEventLocal} onNewNote={() => setIsNewNoteOpen(true)} onEditNote={(n: any, focus?: 'title' | 'content', lineIndex?: number, charOffset?: number) => { setEditingNote(n); setEditingNoteFocus({ focus: focus || 'content', lineIndex, charOffset }); }} /> : view === 'calendar' ? <Calendar key="calendar-view" events={events} user={viewUser} onRefresh={refreshData} onNotify={notify} onAddEvent={addEventLocal} onPatchEvent={patchEventLocal} onRemoveEvent={removeEventLocal} onReconcileEvent={reconcileEventLocal} swipeMode={calSwipeMode} /> : view === 'todo' ? <TodoView todos={todos} folders={todoFolders} user={viewUser} onNotify={notify} onRefresh={refreshData} onPatchTodo={patchTodoLocal} onRemoveTodo={removeTodoLocal} onAddTodo={addTodoLocal} onReconcileTodo={reconcileTodoLocal} onSwipeHint={showSwipeModeHint} onAddEvent={addEventLocal} onReconcileEvent={reconcileEventLocal} onRemoveEvent={removeEventLocal} /> : <NotesView secureSearchQuery={secureSearchMode ? search : ''} onSecureSearchModeChange={handleSecureSearchMode} secureSearchRequest={secureSearchRequest} onSecureSearchRequestHandled={() => setSecureSearchRequest(null)} onSecureUnlockCancel={() => { pendingSecureQueryRef.current = ''; }} notes={notes} folders={noteFolders} user={viewUser} onNotify={notify} onRefresh={refreshData} onNewNote={() => setIsNewNoteOpen(true)} onEditNote={(n: any, focus?: 'title' | 'content', lineIndex?: number, charOffset?: number) => { setEditingNote(n); setEditingNoteFocus({ focus: focus || 'title', lineIndex, charOffset }); }} onPatchNote={patchNoteLocal} onAddNote={addNoteLocal} onReconcileNote={reconcileNoteLocal} onSwipeHint={showSwipeModeHint} />}
    </main>
    {isImportExportOpen && user && <ImportExportPanel user={user} events={events} todos={todos} notes={activeNotes} folders={noteFolders} todoFolders={todoFolders} onClose={() => closeMenuAnd(() => setIsImportExportOpen(false))} onRefresh={refreshData} onNotify={notify} />}
    {isEmailBackupOpen && user && <EmailBackupPanel user={user} onClose={() => closeMenuAnd(() => setIsEmailBackupOpen(false))} onNotify={notify} />}
    {isDataManagementOpen && user && <DataManagementPanel events={events} user={user} onClose={() => closeMenuAnd(() => setIsDataManagementOpen(false))} onRefresh={refreshData} onNotify={notify} />}
    {isAnniversaryOpen && user && <AnniversaryModal events={events} user={user} onClose={() => closeMenuAnd(() => setIsAnniversaryOpen(false))} onRefresh={refreshData} onNotify={notify} />}
    {isTodoLinkPrefOpen && <TodoEventLinkSettingsModal onClose={() => closeMenuAnd(() => setIsTodoLinkPrefOpen(false))} />}
    {isVersionOpen && <VersionModal onClose={() => closeMenuAnd(() => setIsVersionOpen(false))} />}
    {isHelpOpen && <HelpModal onClose={() => closeMenuAnd(() => setIsHelpOpen(false))} />}
    {editingEvent && <EventModal date={editingEvent.start} editingEvent={editingEvent} user={viewUser} notify={notify} onClose={() => setEditingEvent(null)} onRefresh={refreshData} onAddLocal={addEventLocal} onPatchLocal={patchEventLocal} onRemoveLocal={removeEventLocal} onReconcileLocal={reconcileEventLocal} allEvents={events} />}
    {editingTodo && <TodoModal todo={editingTodo} folders={todoFolders} notify={notify} onClose={() => setEditingTodo(null)} onRefresh={refreshData} />}
    {(editingNote || isNewNoteOpen) && <NoteModal note={editingNote} folders={noteFolders} secureFolderId={noteFolders.find((f: any) => f.isSecure)?.id || null} initialFocus={editingNoteFocus?.focus} initialLineIndex={editingNoteFocus?.lineIndex} initialCharOffset={editingNoteFocus?.charOffset} onClose={() => { setEditingNote(null); setIsNewNoteOpen(false); setEditingNoteFocus(null); }} onRefresh={refreshData} onNotify={notify} onAddLocal={addNoteLocal} onPatchLocal={patchNoteLocal} onReconcileLocal={reconcileNoteLocal} onRollbackLocal={rollbackNoteLocal} />}
    {toast && <div className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg shadow-xl text-sm font-bold ${toast.type === 'error' ? 'bg-rose-600 text-white' : 'bg-slate-900 text-white'}`}>{toast.message}</div>}
    {swipeModeHint && <div className="fixed inset-0 z-50 flex items-center justify-center pointer-events-none px-6"><div className="bg-slate-900/70 dark:bg-slate-800/70 text-white text-base sm:text-lg font-medium px-5 py-3 rounded-2xl shadow-2xl text-center animate-in fade-in zoom-in duration-150">{swipeModeHint}</div></div>}
  </div>;
}
