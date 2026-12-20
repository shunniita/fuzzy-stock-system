import { confirmedUnreadableReset, abandon, commit, confirmSaved, inquire, inquireReplacement, load, replace, retry, repository, generationOf } from './browser-repository.ts';
import { restoreSelectionOf } from './restore-selection.ts';
import { navigationOf } from './navigation.ts';
import { operationPicker } from './operation-picker.ts';
import { createHistoryTargetCollector } from '../domain/history-targets.ts';
import type { HistoryTargetCollector } from './history-item-format.ts';
import {
  beginAlternativeRecord,
  beginRework,
  isReworkSource,
  knownZero,
  openBox,
  changeStage,
  correctOccurredAt,
  declareDiscrepancy,
  emptyLedger,
  practiceLedger,
  handOver,
  hold,
  holdReasons,
  ConfirmationRequired,
  InclusionRequired,
  NegativeOnApply,
  isUsable,
  merge,
  move,
  nextStage,
  processNameAt,
  noStage,
  occurredAtOf,
  openIssues,
  openIssuesOf,
  originOf,
  productionOf,
  productionGroupsOf,
  productionIssuesOf,
  recordDefectRemoval,
  recordProvisional,
  recordReworkPart,
  reworksOf,
  recordStop,
  recount, correctMaterialUse,
  release,
  resolveIssue,
  resumeWork,
  split,
  transferProject,
  start,
  stopExcessOf,
  updateStop,
  use,
  voidOf,
  voidRecord,
  type HoldReason,
  type Inclusion,
  type Ledger,
  type Issue,
  type LedgerEvent,
  type Lot,
  type Meta,
  type Project,
  type Stage,
} from '../domain/ledger.ts';
import type { Basis } from '../domain/quantity.ts';
import {
  affectedText,
  basisLabel,
  cumulativeText,
  eventsOf,
  eventText,
  holdLabel,
  inclusionLabel,
  issueLabel,
  jst,
  lastCountText,
  lastUpdatedOf,
  materialsOf,
  projectText,
  caseRef,
  itemNameText,
  itemWithRef,
  itemRef,
  placeName,
  quantityText,
  reworkHistoryOf,
  stageLabel,
  stageText,
  stopText,
  targetLabel,
  termText,
  tokyoText,
  totalsOf,
  totalsText,
} from './format.ts';
import { checkField, choiceField, field, h, section, selectField, textField, type Child, type Values } from './dom.ts';
import { alternativeFields, alternativeOperationOf, alternativeSourceOf } from './alternative-input.ts';
import type { AlternativeOperation } from '../domain/alternative-record.ts';
import { nextProcessOf, own, processOf, processRef, type Master, type Masters } from '../domain/masters.ts';
import { emptySupply } from '../domain/supply.ts';
import { requireQuantityTotals } from '../domain/shortage.ts';
import { processOptions, stopProcessOptions, amount, amountFields, countOrUnknown, MaterialInclusionRequired, formValue, precisionHints, quantityWarnings, quantityStepFor, quantityTargetOf, quantityValue, basisOptions, codeTarget, itemFields, itemOptions, lotOptions as lotChoices, placeOptions as placeChoices, projectField, projectKey, projectOf, registerFromValues, restrictPlaces, workLocationField } from './fields.ts';
import { codeInput, type CodeHolds, type CodeInput } from './code-input.ts';
import { mountForecast } from './supply-forecast.ts';
import { allocationBalance, recountWithReceiptChoice, renderConsumables, renderSupply, supplyAsOf, supplyOps, withProgressConfirmation, type Ctx, type UiOp, type UiSubject } from './supply-ui.ts';
import { fixSubject, otherOperations, type OperationTarget } from './subject-actions.ts';
import { nextLotId, nextSplitId, readMode, simpleOps, writeMode, type Mode } from './mode.ts';
import { consumablesOf } from '../domain/packaging.ts';
import { opNotes } from './op-notes.ts';
import { seedLedger, seedScn02 } from './seed.ts';
import { browserStore, fingerprintOf, initial, nextOpIdOf, sameSnapshot, targetsOf, unknownSinceOf, type CommitResult, type Pending, type RecordContents, type SettleResult, type Snapshot, type UnitState } from './storage.ts';
import { backupFileName, recordCountsOf, viewFileName } from './backup.ts';
import { authorityClient } from './shared-authority.ts';
import { basisOf, cancelledRequestLines, captureDraft, confirmationStale, fieldsOf, panelModel, type CaptureSource, type ConfirmationBasis, type ControlLike, type Decision, type PanelState } from './conflict-ui.ts';
import { conflictPanelNode, type PanelHandlers } from './conflict-panel.ts';
import { clearDraft, discardUnreadableDraft, readDraft, writeDraft } from './conflictdraft.ts';
import { captureShared, recoveryRows, withdrawShared } from './shared-recovery.ts';
import { canonical, hashText, identityKey, openEntry, type ArchiveRow } from './shared-archive.ts';
import { sharedRecoveryPanel } from './shared-recovery-panel.ts';
import { sharedBackupText } from './shared-backup.ts';
import { conflictReviewFingerprint, parseConflictReview, reviewOpLabel, reviewPendingValues, reviewUsage, type ConflictEvidence, type ConflictReview, type ConflictField, type ConflictOrigin } from './conflictrecord.ts';
import { backupResultText, pendingView, requestReset, resetPanel, retryBeforeReload, savePanel, savePresentation, setupTestHooks, type FeedbackOrigin, type ResetRequest, type SaveActions, type SaveView } from './saveui.ts';
import { caseDetailPanel } from './caseview.ts';
import { lotEvidencePanel } from './lot-evidence.ts';
import { needImportOps } from './need-import-ui.ts';
import { itemImportOps } from './item-import-ui.ts';
import { receiptTemplateOps } from './receipt-template-ui.ts';
import { setsPanel, type SetSelection } from './setview.ts';
import { templateNeedsOps } from './template-needs-ui.ts';
import { caseRegistrationOp } from './case-registration-ui.ts';
import { requireTemplateNeedCaptureCapacity } from './template-needs-capacity.ts';
import { recipeStartOps } from './recipe-start-ui.ts';
import { followupPanel } from './followupview.ts';
import { candidatesText, masterKindOf, masterOf, masterOps, mastersPanel, supplyRefsText } from './master-ui.ts';
import { returnIntakeOps } from './return-intake-ui.ts';

const rootNode = document.getElementById('app');
if (rootNode === null) throw new Error('画面のルートがありません');
const appRoot = rootNode;
const supplyForecast = mountForecast(document.getElementById('supply-forecast')!);
const navigation = navigationOf(appRoot);
let mode: Mode = readMode();
appRoot.dataset['mode'] = mode;

let snapshot = initial(emptyLedger, emptySupply);
// 描画は一つの写しから取り出した台帳と供給を使う。更新はuseSnapshotだけで同時に行う。
let ledger = snapshot.ledger;
let supply = snapshot.supply;
let pending: Pending | null = null;
let stale = false;
let resetEpoch = 0;
const codeHolds: CodeHolds = { project: null, location: null };
let saveView: SaveView = { kind: 'ready' };
let saveError: string | null = null;
let resetRequest: ResetRequest | null = null;
let resetOrigin: FeedbackOrigin = 'management';
// 管理操作の結果と回復の確認は、各操作を始めた場所へ別々に表示する。
let notice: string | null = null;
let noticeOrigin: FeedbackOrigin = 'management';
let restoreFromUnreadable = false;
let restoreSelection = 0;
let resetFailure: string | null = null;
let selectedProject = '';
let selectedMaster = '';
let selectedRequest = '';
let selectedEvent = '';
let selectedIssue = '';
let selectionEpoch = 0;
let masterQuery = '';
// 選んだ種類は画面の中だけで持ち、保存しない。
let masterKind: Master['type'] = 'item';
let selectedSet: SetSelection = { product: '', template: '' };

// 書き出した時点の結果だけを取り下げる。復元や保存失敗の案内は残す。
let exportNotice: string | null = null;
function clearExportNotice(): void {
  if (notice === exportNotice) notice = null;
  exportNotice = null;
}

function useSnapshot(next: Snapshot): void {
  clearExportNotice();
  snapshot = next;
  ledger = next.ledger;
  supply = next.supply;
}
let selectedLot: string | null = null;
let currentOp = 'register';
let currentTarget: OperationTarget | undefined;
const filter = { item: '', project: '', location: '' };
let showEmptyLots = false;


function nowIso(): string {
  return `${tokyoText(new Date()).replace(' ', 'T')}+09:00`;
}

// datetime-localは時刻帯を持たないので、日本時間の入力として時刻帯を付ける（NFR-08a）。
function fromLocal(value: string): string {
  return `${value.length === 16 ? `${value}:00` : value}+09:00`;
}

function enteredTime(form: HTMLFormElement): string {
  const unknown = (form.elements.namedItem('occurredUnknown') as HTMLInputElement).checked;
  const value = (form.elements.namedItem('occurredAt') as HTMLInputElement).value;
  return unknown || value === '' ? nowIso() : fromLocal(value);
}

const activeLots = (): Lot[] => Object.values(ledger.lots).filter((l) => l.mergedInto === null);

const lotOptions = (where?: (lot: Lot) => boolean) => lotChoices(ledger, where);
const lotSubject = (where: (lot: Lot) => boolean = () => true): Extract<UiSubject, { kind: 'lot' }> => ({ kind: 'lot', field: 'lot', accepts: lot => lot.mergedInto === null && where(lot) });
const anyLotSubject = lotSubject();
const caseLotSubject = lotSubject(lot => lot.project.kind === 'case');
const reworkSourceSubject = lotSubject(lot => isReworkSource(lot.stage));
const boxLotSubject = lotSubject(lot => lot.stage.kind === 'none' && own(ledger.masters.items, lot.item)?.packaging?.boxUnit === lot.unit);
const lotField = (name = 'lot', label = '対象の保管単位', subject = anyLotSubject) => codeTarget(choiceField(name, label, lotOptions(subject.accepts)), 'lot', { quantity: 'value', basis: 'basis' });
const placeOptions = () => placeChoices(ledger.masters);
const locationField = (label = '場所') => codeTarget(choiceField('location', label, placeOptions()), 'location', { hold: 'location' });
const holdField = () => choiceField('reason', '理由', holdReasons.map((r) => [r, holdLabel[r]]));
const holdsText = (lot: Lot): string => lot.holds.map((r) => holdLabel[r]).join('・') || 'なし';

const reworkField = () => choiceField('reworkId', '対象のやり直し・修理（開始記録・元現物→やり直し・修理分）', ledger.history.flatMap(e => e.kind === 'rework' ? [[e.eventId, `${e.eventId}：${e.lotId} → ${e.childId}（${e.reason}）`] as [string, string]] : []));
// やり直し・修理との組合せと作業区間は domain が検査する。後入力では処置後に統合された枝も選べるよう、統合済みも示す。
const subjectField = () => choiceField('subjectLotId', '処置した対象枝（そのとき作業中・確認検査待ちだったやり直し・修理分）', Object.values(ledger.lots).flatMap(lot => {
  if (lot.stage.kind !== 'working' && lot.stage.kind !== 'inspecting') return [];
  const reworks = reworksOf(ledger, lot.id);
  return reworks.length > 0 ? [[lot.id, `${lot.id}（${stageLabel[lot.stage.kind]}、やり直し・修理${reworks.map(e => e.eventId).join('・')}）`] as [string, string]] : [];
}));
const partCountFields = () => [
  subjectField(),
  h('p', {}, '元のやり直し・修理で実際に行った処置を、実際の日時と理由で記録する。対象枝は処置したときの枝を選ぶ。再完了・引渡し後の後入力も、処置した時点の枝と日時を入れれば記録できる。再完了した物への新しい作業は、やり直し・修理開始から別のやり直し・修理として記録する。帰属を確かめるため、実際の日時は不明にできない。新たなやり直し・修理や外からの返ってきた物を、この部品記録で代用しない。'),
  textField('value', '実際に処置した部品の実数', 'number'), textField('reason', '部品処置の理由'),
];
function partCount(v: Values): number {
  const raw = v.text('value').trim();
  if (raw === '') throw new Error('実際に処置した部品の実数を入力する');
  return quantityValue(raw, v.step?.('value'));
}



// 空欄を黙って不明にも0にもしない。不明はチェックで選ぶ（unknownPairs）。


// 工程が一つもなければ選べる物がないので、登録する場所を示す（要件4.2）。
const processFields = (options = processOptions(ledger.masters)): HTMLElement[] => {
  return [
    ...(options.length === 0 ? [h('p', { class: 'warn' }, '利用中の工程がありません。作業の種類「工程の登録・設定」で工程を登録してください。')] : []),
    choiceField('process', '工程', options),
  ];
};

const noNextProcess = '次工程への置き場が指定されていません。作業の種類「工程の登録・設定」で次工程への置き場を指定してください。';

// 旧版から引き継いだ指定は、利用停止・記録の対象外の場所のこともあり、そのときは選べる渡し先がない。
function nextProcessProblem(masters: Masters): string | null {
  const next = nextProcessOf(masters);
  if (next === null) return noNextProcess;
  return placeChoices(masters).some(([id]) => id === next.id) ? null : `次工程への置き場 ${next.name}（${next.code}）は利用停止中か記録の対象外です。場所の利用を再開するか、作業の種類「工程の登録・設定」で次工程への置き場を指定し直してください。`;
}

// 「この場所で渡した」は担当者が選んだときだけ記録する（ADR-010の例外）。次工程への置き場が使えなくても自動では選ばない。
function nextProcessFields(): HTMLElement[] {
  const here: [string, string] = ['here', 'この場所で渡した'];
  const problem = nextProcessProblem(ledger.masters);
  const next = nextProcessOf(ledger.masters)!;
  const way = problem !== null ? choiceField('handoverWay', '渡し方', [here]) : selectField('handoverWay', '渡し方', [['next', '次工程への置き場へ'], here], 'next');
  // 置き場を使わない渡し方では、置き場の案内も渡した先も手順に関係しない。
  const forNext = problem !== null
    ? h('p', { class: 'warn' }, problem)
    : codeTarget(selectField('location', '渡した先（手元の次工程）', placeOptions().filter(([id]) => id === next.id)), 'location', { hold: 'location' });
  const select = way.querySelector('select')!;
  select.addEventListener('change', () => { forNext.hidden = select.value === 'here'; });
  return problem !== null ? [forNext, way] : [way, forNext];
}

// 作業の開始と材料の使用を一つの入力で記録する。材料の行は使うものだけ選ぶ。
const materialRows = [1, 2, 3] as const;

// 取り外しの対象：取り消していない使用がある案件・用途・品目・単位の保管単位。台帳ごとに一度だけ使用をなめる。
const groupText = (l: Pick<Lot, 'project' | 'item' | 'unit'>) => JSON.stringify([projectKey(l.project), l.item, l.unit]);
let usedCache: { ledger: Ledger; keys: Set<string> } | null = null;
function usedGroupKeys(): Set<string> {
  if (usedCache?.ledger !== ledger) {
    const keys = new Set<string>();
    for (const e of ledger.history) {
      const lot = e.kind === 'use' && !voidOf(ledger, e.eventId) ? ledger.lots[e.lotId] : undefined;
      if (lot) keys.add(groupText(lot));
    }
    usedCache = { ledger, keys };
  }
  return usedCache.keys;
}
const usedLotSubject = lotSubject(lot => usedGroupKeys().has(groupText(lot)));
const voidableSubject = { kind: 'event', field: 'target', accepts: (e: LedgerEvent) => (e.kind === 'use' || e.kind === 'handover' || e.kind === 'removeDefect') && !voidOf(ledger, e.eventId) } as const;
const correctableSubject = { kind: 'event', field: 'target', accepts: (e: LedgerEvent) => e.kind !== 'correctTime' } as const;

function historyChoices(events: readonly LedgerEvent[], withTime = false): [string, string][] {
  const targets = createHistoryTargetCollector({ ledger, supply });
  return events.map(e => [e.eventId, `${e.eventId}：${withTime ? `${jst(occurredAtOf(ledger, e.eventId))}：` : ''}${eventText(ledger, e, targets)}`]);
}

function materialFields(): HTMLElement[] {
  return materialRows.flatMap((i) => [
    codeTarget(selectField(`m${i}lot`, `材料${i}の保管単位`, [['', 'なし'], ...lotOptions(isUsable)]), 'lot', { quantity: `m${i}value`, basis: `m${i}basis` }),
    selectField(`m${i}basis`, `材料${i}の数量の根拠`, [['', '選ぶ'], ...basisOptions]),
    textField(`m${i}value`, `材料${i}の使用数（数が不明なら空欄）`, 'number'),
    inclusionField(`m${i}inclusion`, `材料${i}：最後に数えた数に含まれていたか`),
  ]);
}

// 作業終了・確認の完了・次工程への引渡しは、完了基準に従った次の位置へ一部の数量を移す。
function stageStep(label: string, from: Stage['kind'], toNextProcess = false): Op {
  const subject = lotSubject(lot => lot.stage.kind === from);
  return {
    label,
    subject,
    fields: () => [
      lotField('lot', `対象の保管単位（${stageLabel[from]}）`, subject),
      textField('childId', '移した分の新しいID'),
      ...amountFields(),
      ...(toNextProcess ? nextProcessFields() : []),
    ],
    run: (l, m, v, inc) => {
      const here = toNextProcess && v.text('handoverWay') === 'here';
      const problem = toNextProcess && !here ? nextProcessProblem(l.masters) : null;
      if (problem !== null) throw new Error(problem);
      const lot = l.lots[v.text('lot')]!;
      const { basis, value } = amount(v);
      const changed = changeStage(l, m, lot.id, v.text('childId'), basis, value, nextStage(lot.stage)!, inc);
      // 渡し先の欄は指定の場所を示すだけなので、指定から渡し先を取り、記録の時点で対象外かの判断は台帳に任せる。
      return toNextProcess && !here ? move(changed, { ...m, eventId: `${m.eventId}-m` }, v.text('childId'), nextProcessOf(l.masters)!.id) : changed;
    },
  };
}

// 最初の選択肢が選ばれたまま再送すると、答えていないのに回答として扱われるので、空を先頭に置く。回答を求められるまで隠す。
function inclusionField(name: string, label: string): HTMLLabelElement {
  const node = selectField(name, label, [['', '選ぶ'], ...(Object.keys(inclusionLabel) as Inclusion[]).map((k) => [k, inclusionLabel[k]] as const)]);
  node.hidden = true;
  return node;
}

// 不足品目の単位は、複数の単位を持つ品目（ネジの本・箱）で取り違えないよう選んで記録する（MFG-08a）。
function shortageFields(): HTMLElement[] {
  const itemSelect = codeTarget(selectField('shortageItem', '不足品目', [['', 'なし'], ...itemOptions(ledger.masters)]), 'item', { quantity: 'shortageValue' });
  const unitSelect = selectField('shortageUnit', '不足数の単位', [['', 'なし']]);
  itemSelect.addEventListener('change', () => {
    const id = itemSelect.querySelector('select')!.value;
    const units = own(ledger.masters.items, id)?.units ?? [];
    const options = units.length === 1 ? units : ['', ...units];
    unitSelect.querySelector('select')!.replaceChildren(...options.map((u) => h('option', { value: u }, u || '選ぶ')));
  });
  return [itemSelect, unitSelect];
}

const openStopField = () =>
  choiceField(
    'stop',
    '中断',
    Object.values(ledger.stops)
      .filter((s) => s.resumedBy === null)
      .map((s) => [s.id, `${s.id}：${stopText(ledger.masters, s)}`]),
  );
const affectedFields = () => [textField('affected', '影響数（工程内数の内数）', 'number'), checkField('affectedUnknown', '影響数は不明')];

function cause(v: Values) {
  return v.checked('causeUnknown') ? ({ kind: 'unknown' } as const) : ({ kind: 'stated', text: v.text('causeText') } as const);
}

type Op = {
  label: string;
  subject?: UiSubject;
  fields: () => HTMLElement[];
  run: (l: Ledger, m: Meta, v: Values, inclusion: Inclusion | undefined) => Ledger;
};

const resolveCloseLabel = '閉じる（数量に反映済み・適用しない）';

const ops = {
  register: {
    label: '現物の登録',
    fields: () => [
      textField('newId', '新しい保管単位のID（文字列のまま保存）'),
      ...itemFields(ledger.masters),
      projectField(ledger.masters),
      locationField(),
      selectField('stage', '作業の状態', [['none', stageLabel.none], ['working', stageLabel.working], ['inspecting', stageLabel.inspecting], ['awaitingHandover', stageLabel.awaitingHandover]]),
      selectField('process', '工程（作業なしでは不要）', [['', 'なし'], ...processOptions(ledger.masters)]),
      ...amountFields(),
    ],
    run: (l, m, v) => registerFromValues(l, m, v),
  },
  start: {
    label: '作業の開始',
    fields: () => [
      ...processFields(),
      textField('newId', '作業中の保管単位の新しいID'),
      ...itemFields(ledger.masters),
      projectField(ledger.masters),
      workLocationField(ledger.masters, placeOptions()),
      ...amountFields(),
      ...materialFields(),
    ],
    // 材料の使用と作業の開始は一つの入力なので、どれかで失敗したら全部を台帳に残さない（DAT-04・AT-39）。
    run: (l, m, v) => {
      const process = processOf(l.masters, v.text('process'));
      if (!process) throw new Error('工程を選ぶ');
      const id = v.text('newId');
      const materials: string[] = [];
      let next = l;
      for (const i of materialRows) {
        const lot = v.text(`m${i}lot`);
        // 数量や根拠だけ入れた行を黙って捨てない。使わない行は全部を空にする。
        if (lot === '' && (v.text(`m${i}basis`) !== '' || v.text(`m${i}value`).trim() !== '')) {
          throw new Error(`材料${i}の保管単位を選ぶ（使わない材料なら根拠と数量も空にする）`);
        }
        if (lot === '') continue;
        if (v.text(`m${i}basis`) === '') throw new Error(`材料${i}の数量の根拠を選ぶ`);
        const { basis, value } = amount(v, `m${i}`);
        const eventId = `${m.eventId}-u${i}`;
        // 包含の回答は材料のまとまりごとの最後に数えた数に対するので、材料ごとに答えさせる。
        const answer = v.text(`m${i}inclusion`) as Inclusion | '';
        try {
          next = use(next, { ...m, eventId }, lot, basis, value, `${id}の着手（工程${processNameAt(l, m.eventId, process.id)}）`, answer === '' ? undefined : answer);
        } catch (err) {
          if (err instanceof InclusionRequired) throw new MaterialInclusionRequired(`材料${i}：${err.message}`, `m${i}inclusion`);
          throw err;
        }
        materials.push(eventId);
      }
      const { basis, value } = amount(v);
      return start(next, m, { id, item: v.text('item'), unit: v.text('unit'), project: projectOf(v), location: v.text('location') }, process, basis, value, materials);
    },
  },
  finish: stageStep('作業終了', 'working'),
  reworkBegin: {
    label: 'やり直し・修理を開始',
    subject: reworkSourceSubject,
    fields: () => [
      h('p', {}, '手元の完成（渡す前）か確認待ちで、元の現物と数量が分かる分を同じ工程へ戻す。確認で不合格になった物もここから戻す。作業をしていない返ってきた物は仮の記録の新規割当後に「返ってきた物のやり直し・修理を開始」を使う。専用の取消は未実装。'),
      lotField('lot', 'やり直し・修理元の保管単位', reworkSourceSubject),
      textField('childId', 'やり直し・修理分の新しいID'), ...amountFields(), textField('reason', 'やり直し・修理の理由'),
    ],
    run: (l, m, v, inc) => {
      const { basis, value } = amount(v);
      return beginRework(l, m, v.text('lot'), v.text('childId'), basis, value, v.text('reason'), inc);
    },
  },
  reworkReplace: {
    label: 'やり直し・修理の交換部品を使用',
    fields: () => [reworkField(), codeTarget(choiceField('lot', '交換元の未使用部品', lotOptions(isUsable)), 'lot'), ...partCountFields(), h('p', {}, '同じ案件・用途か共通在庫から、実際に交換へ使った数だけ減らす。元の作業の開始材料は巻き戻さない。')],
    run: (l, m, v, inc) => recordReworkPart(l, m, { action: 'replace', reworkId: v.text('reworkId'), subjectLotId: v.text('subjectLotId'), lotId: v.text('lot'), value: partCount(v), reason: v.text('reason') }, inc),
  },
  reworkDiscard: {
    label: 'やり直し・修理で取り外した部品を廃棄',
    fields: () => [reworkField(), ...itemFields(ledger.masters, null), ...partCountFields(), h('p', {}, '取り外して廃棄した実数を記録する。未使用品の記録上の数は減らさない。利用停止中の品目は新たに指定できない。必要なら登録情報の利用再開を確認する。')],
    run: (l, m, v) => recordReworkPart(l, m, { action: 'discard', reworkId: v.text('reworkId'), subjectLotId: v.text('subjectLotId'), item: v.text('item'), unit: v.text('unit'), value: partCount(v), reason: v.text('reason') }),
  },
  reworkRecover: {
    label: 'やり直し・修理で取り外した部品を回収',
    fields: () => [reworkField(), textField('newId', '回収品の新しいID'), ...itemFields(ledger.masters, null), locationField(), ...partCountFields(), h('p', {}, '実際に取り外して回収した数を、やり直し・修理と同じ案件・用途の新しい保管単位へ記録する。使用可否確認待ちを付け、確認するまで使える数に含めない。新しい保管単位を作るため、案件・用途・品目・場所が利用停止中なら回収を記録できない。必要なら登録情報の利用再開を確認する。')],
    run: (l, m, v) => recordReworkPart(l, m, { action: 'recover', reworkId: v.text('reworkId'), subjectLotId: v.text('subjectLotId'), lotId: v.text('newId'), item: v.text('item'), unit: v.text('unit'), location: v.text('location'), value: partCount(v), reason: v.text('reason') }),
  },
  inspect: stageStep('確認の完了', 'inspecting'),
  toNext: stageStep('次の作業へ渡す', 'awaitingHandover', true),
  stageFix: {
    label: '作業の状態の訂正',
    subject: anyLotSubject,
    fields: () => [
      lotField(),
      textField('childId', '位置を変える分の新しいID'),
      ...amountFields(),
      choiceField('to', '正しい位置', (Object.keys(stageLabel) as Stage['kind'][]).map((k) => [k, stageLabel[k]])),
      selectField('process', '工程（作業なしから変えるときだけ）', [['', '今の工程のまま'], ...processOptions(ledger.masters)]),
    ],
    run: (l, m, v, inc) => {
      const lot = l.lots[v.text('lot')]!;
      const kind = v.text('to') as Stage['kind'];
      const process = processOf(l.masters, v.text('process')) ?? (lot.stage.kind === 'none' ? undefined : lot.stage.process);
      if (kind !== 'none' && !process) throw new Error('作業なしから変えるときは工程を選ぶ');
      const to: Stage = kind === 'none' || !process ? noStage : { kind, process };
      const { basis, value } = amount(v);
      return changeStage(l, m, lot.id, v.text('childId'), basis, value, to, inc, true);
    },
  },
  stop: {
    label: '作業の中断',
    fields: () => [
      ...processFields(stopProcessOptions(ledger)),
      ...itemFields(ledger.masters),
      projectField(ledger.masters),
      textField('reason', '中断した理由'),
      ...shortageFields(),
      textField('shortageValue', '不足数（不明なら空欄）', 'number'),
      ...affectedFields(),
    ],
    run: (l, m, v) => {
      const raw = v.text('shortageValue').trim();
      const shortage = v.text('shortageItem') ? { item: v.text('shortageItem'), unit: v.text('shortageUnit'), value: raw === '' ? null : quantityValue(raw, v.step?.('shortageValue')) } : null;
      if (!shortage && (raw !== '' || v.text('shortageUnit') !== '')) throw new Error('不足数を入れるなら不足品目を選ぶ');
      const affected = countOrUnknown(v, 'affected', '影響数');
      return recordStop(l, m, { process: v.text('process'), item: v.text('item'), unit: v.text('unit'), project: projectOf(v), reason: v.text('reason'), shortage, affected });
    },
  },
  stopUpdate: {
    label: '中断した数の更新',
    fields: () => [openStopField(), ...affectedFields()],
    run: (l, m, v) => updateStop(l, m, v.text('stop'), countOrUnknown(v, 'affected', '影響数')),
  },
  resume: {
    label: '作業の再開',
    fields: () => [openStopField()],
    run: (l, m, v) => resumeWork(l, m, v.text('stop')),
  },
  void: {
    label: '間違えた記録の取り消し',
    subject: voidableSubject,
    fields: () => [
      choiceField(
        'target',
        '取り消す操作',
        historyChoices(ledger.history.filter(voidableSubject.accepts)),
      ),
      textField('reason', '取り消す理由'),
    ],
    run: (l, m, v) => voidRecord(l, m, v.text('target'), v.text('reason')),
  },
  use: {
    label: '使用',
    subject: anyLotSubject,
    fields: () => [lotField(), ...amountFields(), textField('usedFor', '使用先の案件・用途・作業')],
    run: (l, m, v, inc) => {
      const { basis, value } = amount(v);
      return use(l, m, v.text('lot'), basis, value, v.text('usedFor'), inc);
    },
  },
  handover: {
    label: '外へ出す',
    subject: anyLotSubject,
    fields: () => [lotField(), ...amountFields(), textField('counterpart', '相手先または処置')],
    run: (l, m, v, inc) => {
      const { basis, value } = amount(v);
      return handOver(l, m, v.text('lot'), basis, value, v.text('counterpart'), inc);
    },
  },
  move: {
    label: '移動',
    subject: anyLotSubject,
    fields: () => [lotField(), locationField('移動先')],
    run: (l, m, v) => move(l, m, v.text('lot'), v.text('location')),
  },
  splitMove: {
    label: '一部を分けて移動',
    subject: anyLotSubject,
    fields: () => [
      lotField(),
      textField('childId', '分けた分の新しいID'),
      ...amountFields(),
      locationField('移動先'),
    ],
    // 分割と移動は一つの入力なので、移動で失敗したら分割も台帳に残さない（FH-A03）。
    run: (l, m, v, inc) => {
      const { basis, value } = amount(v);
      const parted = split(l, m, v.text('lot'), v.text('childId'), basis, value, inc);
      return move(parted, { ...m, eventId: `${m.eventId}-m` }, v.text('childId'), v.text('location'));
    },
  },
  split: {
    label: '分割',
    subject: anyLotSubject,
    fields: () => [lotField(), textField('childId', '分けた分の新しいID'), ...amountFields()],
    run: (l, m, v, inc) => {
      const { basis, value } = amount(v);
      return split(l, m, v.text('lot'), v.text('childId'), basis, value, inc);
    },
  },
  openBox: {
    label: '開封',
    subject: boxLotSubject,
    fields: () => {
      const boxes = textField('boxes', '開ける箱の数', 'integer');
      boxes.querySelector('input')!.value = '1';
      return [lotField('lot', '開ける箱の保管単位', boxLotSubject), boxes, textField('childId', '開けた中身の新しいID'), textField('counted', '開けた中身を数えた数', 'number')];
    },
    run: (l, m, v, inc) => {
      const counted = v.text('counted').trim();
      if (counted === '') throw new Error('開けた中身を数えた数を入力する');
      const boxes = v.text('boxes').trim();
      if (!/^[0-9]+$/.test(boxes)) throw new Error('開ける箱の数は正の整数');
      return openBox(l, m, { lotId: v.text('lot'), childId: v.text('childId'), boxes: Number(boxes), counted: quantityValue(counted) }, inc);
    },
  },
  removeDefect: {
    label: '組み付け後の不良を外す',
    subject: usedLotSubject,
    fields: () => {
      const newId = textField('newId', '手元に置く保管単位の新しいID');
      newId.querySelector('input')!.value = nextLotId(ledger.lots);
      return [
        lotField('lot', '外した部品を使った保管単位', usedLotSubject),
        textField('removed', '外した数', 'number'),
        textField('reason', '外した理由'),
        selectField('kept', '外した物', [['none', '手元に置かない（廃棄・返送済みなど）'], ['kept', '不良として手元に置く']], 'none'),
        selectField('location', '置く場所（手元に置くとき）', [['', 'なし'], ...placeOptions()]),
        newId,
      ];
    },
    run: (l, m, v) => {
      const lot = l.lots[v.text('lot')];
      if (!lot) throw new Error('外した部品を使った保管単位を選ぶ');
      const raw = v.text('removed').trim();
      if (raw === '') throw new Error('外した数を入力する');
      const kept = v.text('kept') === 'kept' ? { lotId: v.text('newId'), location: v.text('location') } : null;
      return recordDefectRemoval(l, m, { project: lot.project, item: lot.item, unit: lot.unit, value: quantityValue(raw), reason: v.text('reason'), kept });
    },
  },
  transfer: {
    label: '案件・用途の付け替え',
    subject: caseLotSubject,
    fields: () => [
      lotField('lot', '元案件・用途の保管単位', caseLotSubject),
      codeTarget(choiceField('toProject', '先案件・用途', Object.values(ledger.masters.cases).filter(c => c.active).map(c => [c.id, caseRef(ledger.masters, c.id)])), 'project'),
      textField('childId', '振替した分の新しいID'),
      ...amountFields(),
    ],
    run: (l, m, v, inc) => {
      const { basis, value } = amount(v);
      return transferProject(l, m, v.text('lot'), v.text('childId'), { kind: 'case', id: v.text('toProject') }, basis, value, inc);
    },
  },
  merge: {
    label: '統合',
    subject: anyLotSubject,
    fields: () => [lotField('lot', '統合元'), lotField('target', '統合先')],
    run: (l, m, v) => merge(l, m, v.text('lot'), v.text('target')),
  },
  recount: {
    label: '数えて確認・訂正',
    subject: anyLotSubject,
    fields: () => [
      codeTarget(choiceField('lot', '対象の保管単位', lotOptions(anyLotSubject.accepts)), 'lot'),
      textField('value', '保管単位全体を数えた数', 'number'),
      checkField('causeUnknown', '原因不明', true),
      textField('causeText', '原因の記述（原因不明でなければ）'),
    ],
    run: (l, m, v, inc) => {
      const raw = v.text('value').trim();
      if (raw === '') throw new Error('数えた数を入力する');
      const remaining = quantityValue(raw, v.step?.('value'));
      const useId = v.text('materialUse');
      if (!useId) return recount(l, m, v.text('lot'), remaining, cause(v), inc);
      const basis = v.text('materialBasis'), actual = v.text('materialValue').trim();
      if (!actual) throw new Error('訂正後の使用数を入力する（使わなかった場合は0）');
      if (basis !== 'counted' && basis !== 'approximate') throw new Error('訂正後の使用数の根拠を選ぶ');
      return correctMaterialUse(l, m, v.text('lot'), remaining, {
        useId, basis, value: quantityValue(actual, v.step?.('value')), text: v.text('materialReason'),
      }, inc);
    },
  },
  hold: {
    label: '取り分ける',
    subject: anyLotSubject,
    fields: () => [lotField(), holdField(), textField('value', '一部だけ取り分ける数（全部なら空欄）', 'number'), textField('childId', '一部を分けた新しいID'), textField('note', 'メモ（任意）')],
    // 一部だけのときは、数えた数を分割してから分けた分を取り分ける（余った分の振り分けと同じ形）。どちらかで失敗したら全部を未適用にする。
    run: (l, m, v, inc) => {
      const part = v.text('value').trim(), reason = v.text('reason') as HoldReason, note = v.text('note') || undefined;
      if (part === '') return hold(l, m, v.text('lot'), reason, note);
      const childId = v.text('childId');
      const divided = split(l, m, v.text('lot'), childId, 'counted', quantityValue(part, v.step?.('value')), inc);
      return hold(divided, { ...m, eventId: `${m.eventId}-h` }, childId, reason, note);
    },
  },
  release: {
    label: '取り分けを戻す',
    subject: anyLotSubject,
    fields: () => [lotField(), holdField(), textField('note', 'メモ（任意。予備を外すときは交換の理由が必要）')],
    run: (l, m, v) => release(l, m, v.text('lot'), v.text('reason') as HoldReason, v.text('note') || undefined),
  },
  declare: {
    label: '数の食い違いをメモする',
    subject: anyLotSubject,
    fields: () => [lotField(), textField('note', '申告の内容')],
    run: (l, m, v) => declareDiscrepancy(l, m, v.text('lot'), v.text('note')),
  },
  provisional: {
    label: '仮の記録',
    fields: () => [
      choiceField('direction', '内容', [
        ['found', '見つかった'],
        ['removed', 'なくなった'],
      ]),
      codeTarget(selectField('item', '品目', [['', '不明'], ...itemOptions(ledger.masters)]), 'item', { quantity: 'value', basis: 'basis' }),
      codeTarget(selectField('location', '場所', [['', '不明'], ...placeOptions()]), 'location', { hold: 'location' }),
      ...amountFields(),
      textField('note', '備考（読取文字列等もそのまま）'),
    ],
    run: (l, m, v) => {
      const { basis, value } = amount(v);
      const direction = v.text('direction') === 'found' ? 'found' : 'removed';
      return recordProvisional(l, m, { direction, item: v.text('item') || null, location: v.text('location') || null, basis, value, note: v.text('note') });
    },
  },
  correctTime: {
    label: '実際の日時の訂正',
    subject: correctableSubject,
    fields: () => [
      choiceField(
        'target',
        '訂正する操作',
        historyChoices(ledger.history.filter(correctableSubject.accepts), true),
      ),
      textField('corrected', '正しい実際の日時（日本時間）', 'datetime-local'),
      checkField('correctedUnknown', '正しい実際の日時も不明'),
    ],
    run: (l, m, v) => {
      if (!v.checked('correctedUnknown') && v.text('corrected') === '') throw new Error('正しい実際の日時を入力するか、不明を選ぶ');
      return correctOccurredAt(l, m, v.text('target'), v.checked('correctedUnknown') ? null : fromLocal(v.text('corrected')));
    },
  },
  resolve: {
    label: '確認事項を片付ける',
    subject: { kind: 'issue', field: 'issue', accepts: (i: Issue) => i.resolution === null },
    fields: () => [
      choiceField('issue', '確認事項', openIssues(ledger).map((i) => [i.id, `${i.id}：${issueLabel[i.reason]}（${i.lotId ?? '対象なし'}）`])),
      choiceField('outcome', '解消の仕方', [
        ['close', resolveCloseLabel],
        ['apply', '適用する（保留した操作をこの保管単位の数量へ反映）'],
      ]),
    ],
    run: (l, m, v, inc) => {
      try {
        return resolveIssue(l, m, v.text('issue'), v.text('outcome') === 'apply' ? 'apply' : 'close', inc);
      } catch (error) {
        if (!(error instanceof NegativeOnApply)) throw error;
        throw new Error(`${error.message}。先に「数えて確認・訂正」で今の数を記録する。保留した操作がその数に含まれていれば「${resolveCloseLabel}」を選ぶ`);
      }
    },
  },
} satisfies Record<string, Op>;

const ctx: Ctx = { ledger: () => ledger, supply: () => supply, asOfChanged: () => renderFollowup(), openConsumableSettings: () => {
  switchOperation(Object.keys(ledger.masters.items).length === 0 ? 'masterItem' : 'masterConsumable');
}, openCase: caseId => {
  selectedProject = caseId;
  renderCase();
  navigation.select({ kind: 'destination', destination: 'supply' });
  document.getElementById('case-h')!.focus();
}, openOperation: key => switchOperation(key, null) };
const masters = masterOps(ctx);

// 既存の台帳の操作は、台帳だけを更新する操作として包む。供給の操作は supply-ui が持つ。
const allOps: Record<string, UiOp> = {
  ...Object.fromEntries(
    Object.entries(ops).map(([key, op]): [string, UiOp] => [
      key,
      { label: op.label, ...('subject' in op ? { subject: op.subject } : {}), fields: op.fields, run: (s, m, v, inc) => ({ state: { ...s, ledger: op.run(s.ledger, m, v, inc) } }) },
    ]),
  ),
  ...supplyOps(ctx),
  ...needImportOps(ctx),
  ...itemImportOps(ctx, async bytes => (await importWithRetry('xlsx')).firstSheetRowsOf(bytes)),
  ...receiptTemplateOps(ctx),
  ...templateNeedsOps(ctx, () => nextOpIdOf(snapshot), templateNeedsPreflight),
  ...recipeStartOps(ctx),
  ...masters,
  masterCase: caseRegistrationOp(masters['masterCase']!, ctx, () => nextOpIdOf(snapshot), templateNeedsPreflight),
  ...returnIntakeOps(ctx),
};
// 受け入れた現物の数え直しでは、実際に受け取った数の扱いを必須で選ばせる（直し忘れを防ぐ）。
allOps['recount'] = recountWithReceiptChoice(allOps['recount']!, ctx);
for (const [key, op] of Object.entries(allOps)) allOps[key] = withProgressConfirmation(op);

let message: { kind: 'ok' | 'error' | 'prompt'; text: string } | null = null;

function switchBlockedReason(): string | null {
  if (conflict !== null && conflict.kind !== 'resolved') return '未解消の更新競合があるため、操作を切り替えられません。上の更新競合の照合を先に終えてください。';
  if (pending !== null) return '保存中の入力があるため、操作を切り替えられません。保存の状態で照会・再試行・取りやめを選んでください。';
  if (stale) return '別の画面で記録が保存されたため、操作を切り替えられません。再読込してください。';
  if (saveView.kind === 'unreadable') return '保存記録を読み込めないため、操作を切り替えられません。';
  if (persistenceBusy) return '保存の処理中のため、操作を切り替えられません。終わってからもう一度選んでください。';
  return null;
}

// target は undefined で現在の対象を保ち、null で対象の固定を外す。
function switchOperation(key: string, target?: OperationTarget | null): void {
  const blocked = switchBlockedReason();
  if (blocked !== null) {
    // 入力欄を描き直すと退避中の元入力を消すので、理由だけを足す。
    document.querySelector('#input [data-switch-blocked]')?.remove();
    const note = h('p', { role: 'status', tabindex: '-1', 'data-switch-blocked': '' }, blocked);
    document.getElementById('input')!.append(note);
    note.focus();
    return;
  }
  if (key === currentOp && (target === undefined || (target === null ? currentTarget === undefined : target.kind === currentTarget?.kind && target.id === currentTarget.id))) return;
  if (hasEditedLiveInput() && !window.confirm('未保存の入力を破棄して、操作を切り替えますか。')) return;
  clearInputFeedback();
  currentOp = key;
  currentTarget = target ?? undefined;
  message = null;
  renderInput();
  focusInput();
}

// 簡単操作モードでは操作の選択欄を隠すので、最初に入力する欄へ移す。
function focusInput(): void {
  const first = mode === 'simple' || currentOp === 'register' ? '#input form :is(input, select, textarea):not([type=hidden]):not(:disabled):not([name=op])' : '#input [name=op]';
  const focusable = [...document.querySelectorAll<HTMLElement>(first)].find((node) => node.offsetParent !== null);
  focusable?.focus();
  focusable?.scrollIntoView({ block: 'center' });
}

// 簡単操作モードでは、入口に出す操作を公開計画の範囲に絞る。二段選択とその入力は絞らない。
function visibleOps(): Readonly<Record<string, UiOp>> {
  return mode === 'advanced' ? allOps : Object.fromEntries(Object.entries(allOps).filter(([key]) => simpleOps.has(key)));
}

// 書きかけの入力はモードに合わせて描き直せない（欄の固定・表示が変わる）ので、記録か取りやめまで切り替えない。
function setMode(next: Mode): boolean {
  if (hasEditedLiveInput()) return false;
  mode = next;
  writeMode(next);
  appRoot.dataset['mode'] = next;
  // 簡単操作モードは案件・用途の絞り込み欄を出さないので、前のモードで付けた絞り込みを残さない。
  filter.item = filter.project = filter.location = '';
  renderViews();
  renderInput();
  return true;
}

function renderInput(): void {
  const root = section('input');
  liveInput = null;
  if (stale && message?.kind === 'error') root.append(h('p', { class: 'error', role: 'status' }, message.text));
  if (conflict !== null && conflict.kind !== 'resolved') {
    if (stale) root.append(h('p', {}, saveView.kind === 'replaceUncertain' ? '復元の途中で保存先の状態を確かめられなくなった。再読込してください。' : '別の画面で記録が保存された。再読込してください。'));
    root.append(h('p', {}, conflict.kind === 'saveFailed' ? '入力を退避できていません。元の入力をこの画面に残しています。再読込せず、上の更新競合の欄の元入力を転記してください。' : '未解消の更新競合があります。上の照合を終えるまで、新しい入力は作りません。'));
    if (conflict.kind === 'saveFailed' && heldForm !== null) root.append(heldForm);
    return;
  }
  heldForm = null;
  if (pending !== null || stale) {
    root.append(h('p', {}, stale ? (saveView.kind === 'replaceUncertain' ? '復元の途中で保存先の状態を確かめられなくなった。再読込してください。' : '別の画面で記録が保存された。再読込してください。') : '保存中の入力を照会・再試行・取りやめで確かめてから、新しい記録を入力してください。'));
    return;
  }
  const capture: FormCapture = { opId: nextOpIdOf(snapshot), op: allOps[currentOp]!, alternative: alternativeOperationOf(currentOp), baseRevision: snapshot.revision, epoch: resetEpoch, metadata: null, units: null, code: null };
  const picker = operationPicker(allOps, currentOp);
  const opSelect = picker.operation;
  opSelect.addEventListener('input', event => event.stopPropagation());
  opSelect.addEventListener('change', (event) => {
    event.stopPropagation();
    const key = opSelect.value;
    opSelect.value = currentOp;
    switchOperation(key);
  });
  const choice = field('操作', opSelect);
  choice.className = 'operation-choice';
  const stop = (text: string) => root.append(picker.browsing, choice, h('p', { role: 'status' }, text));
  const subject = capture.op.subject;
  if (currentTarget !== undefined && !targetFits(currentTarget)) {
    // 記録の結果で対象が条件を外れた直後は、記録できたことを理由の前に残す。
    stop(`${message?.kind === 'ok' ? `${message.text}。` : ''}対象 ${currentTarget.id} は現在この操作を記録できません。${targetOrigin[currentTarget.kind]}から別の操作を選んでください。`);
    return;
  }
  // 最初の選択肢が選ばれたまま再送すると、答えていないのに回答として扱われるので、空を先頭に置く。
  const inclusion = inclusionField('inclusion', '最後に数えた数に含まれていたか');
  // 衝突・重複の確認は、求められるまで隠す。確認したあとに入力を変えたら、確認をやり直させる。
  const confirm = checkField('confirmed', '確認した（上の内容を確かめたうえで記録する）');
  confirm.hidden = true;
  const form = h(
    'form',
    { 'aria-label': '操作の入力' },
    choice,
    ...capture.op.fields(),
    ...alternativeFields(capture.alternative),
    textField('occurredAt', '実際の日時（日本時間）', 'datetime-local'),
    checkField('occurredUnknown', '実際の日時は不明'),
    inclusion,
    confirm,
    h('button', { type: 'submit' }, '記録する'),
  );
  try {
    if (currentTarget !== undefined) fixTarget(form, capture.op, currentTarget);
    if (childIdOps.has(currentOp)) suggestSplitId(form);
    if (newIdOps.has(currentOp)) suggestNewId(form);
    if (mode === 'simple' && currentOp === 'register' && currentTarget === undefined) simpleRegister(form);
  }
  catch (error) {
    stop(error instanceof Error ? error.message : String(error));
    return;
  }
  (form.elements.namedItem('occurredAt') as HTMLInputElement).value = nowIso().slice(0, 16);
  for (const [box, input] of unknownPairs) exclusive(form, box, input);
  const confirmBox = confirm.querySelector('input')!;
  const isConfirmBox = (target: EventTarget | null) => target === confirmBox || (target instanceof HTMLInputElement && target.dataset['receiptConfirm'] !== undefined);
  const resetConfirm = (event: Event) => {
    // 確認欄は記録の内容を変えないので、確認欄同士では外し合わない。外し合うと二つの確認を同時に満たせない。
    if (isConfirmBox(event.target)) return;
    for (const box of form.querySelectorAll<HTMLInputElement>('[data-receipt-confirm]')) box.checked = false;
    confirmBox.checked = false;
    confirm.hidden = true;
  };
  // 確認欄は確認を求める文に応える欄なので、入力の修正として扱わない。
  const clearFeedback = (event: Event) => { if (!isConfirmBox(event.target)) clearInputFeedback(); };
  form.addEventListener('input', clearFeedback);
  form.addEventListener('change', clearFeedback);
  form.addEventListener('input', resetConfirm);
  form.addEventListener('change', resetConfirm);
  form.addEventListener('change', event => {
    const field = event.target;
    if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement)) return;
    // 同じ入力の再送では担当者・日時を保持する。別ファイルの選択は新しい入力。
    if (field.name === 'itemImportFile' && capture.units === null) capture.metadata = null;
    resetInclusion(form, field.name);
  });
  // 実際の日時が不明なら、台帳が判断に使う記録の時点（今）で絞る。
  const syncPlaces = () => restrictPlaces(form, ledger.masters, enteredTime(form), currentOp === 'move' || currentOp === 'splitMove' ? own(ledger.lots, formValue(form)('lot') ?? '')?.location : undefined);
  form.addEventListener('input', syncPlaces);
  form.addEventListener('change', syncPlaces);
  syncPlaces();
  precisionHints(form, ledger, supply);
  quantityWarnings(form, ledger, currentOp, () => occurredOf(form));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void guarded(() => submit(form, !inclusion.hidden, capture));
  });
  const note = opNotes[currentOp];
  if (note !== undefined) choice.after(h('p', { class: 'op-note' }, note));
  capture.code = codeInput(form, ledger, capture.op.label, codeHolds);
  root.append(capture.code.trigger, capture.code.node, picker.browsing, ...(mode === 'simple' ? [h('p', { class: 'simple-op' }, capture.op.label)] : []), form);
  if (message) root.append(h('p', { class: message.kind === 'error' ? 'error' : '', role: 'status' }, message.text));
  liveInput = { form, capture, initial: fieldsOf(controlsOf(form, capture.code)), initialActor: actorSelect.value, initialOccurredAt: occurredOf(form), baseLastWriter: snapshot.lastWriter, generation: generationOf(snapshot) };
}

// 「不明」のチェックと値の欄の組。両方があると、どちらかを黙って捨てることになる。
const unknownPairs = [
  ['occurredUnknown', 'occurredAt'],
  ['causeUnknown', 'causeText'],
  ['valueUnknown', 'value'],
  ['correctedUnknown', 'corrected'],
  ['affectedUnknown', 'affected'],
  ['codeNone', 'code'],
] as const;

// 最後に触った側を画面上で残す。チェックを入れれば値の欄を空にし、値を入れればチェックを外す。
function exclusive(form: HTMLFormElement, boxName: string, inputName: string): void {
  const box = form.elements.namedItem(boxName) as HTMLInputElement | null;
  const input = form.elements.namedItem(inputName) as HTMLInputElement | null;
  if (!box || !input) return;
  box.addEventListener('change', () => {
    if (box.checked) input.value = '';
  });
  input.addEventListener('input', () => {
    if (input.value !== '') box.checked = false;
  });
}

// 包含の回答は対象と発生日時に対応する。材料の選び直しはその行だけを戻す。
function resetInclusion(form: HTMLFormElement, name: string): void {
  const all = name === 'occurredAt' || name === 'occurredUnknown';
  const material = /^(m\d+|e\d+u\d+)lot$/.exec(name);
  if (!all && !material && name !== 'lot' && name !== 'issue') return;
  for (const answer of form.querySelectorAll<HTMLSelectElement>('select[name$="inclusion"]')) {
    if (!all && answer.name !== (material?.[1] ?? '') + 'inclusion') continue;
    answer.value = '';
    answer.parentElement!.hidden = true;
  }
}

type FormCapture = { opId: string; op: UiOp; alternative: AlternativeOperation | null; baseRevision: number; epoch: number; metadata: { actor: string; recordedAt: string } | null; units: UnitState[] | null; code: CodeInput | null };

let persistenceBusy = false;
let sharedChangePending = false;
async function guarded(action: () => Promise<void>): Promise<void> {
  if (persistenceBusy) throw new Error('保存処理の完了を待ってください');
  persistenceBusy = true;
  const app = document.getElementById('app')!;
  const inert = app.inert;
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const focusOrigin = active?.closest('#save, #management-feedback, #input')?.id;
  app.inert = true;
  try { await action(); }
  finally {
    persistenceBusy = false; app.inert = inert;
    if (active?.isConnected) active.focus();
    else if (focusOrigin !== undefined) {
      const target = focusOrigin === 'input' ? document.querySelector<HTMLElement>('#input [name=op]')
        : document.getElementById(focusOrigin === 'save' ? 'save-h' : navigation.current === 'management' ? 'management-feedback-h' : `nav-${navigation.current}`);
      target?.focus();
    }
    if (focusOrigin === 'input' && message?.kind === 'ok') document.querySelector<HTMLElement>('#input > [role=status]')?.scrollIntoView({ block: 'center' });
    if (sharedChangePending) void checkSharedChanges();
  }
}

async function checkSharedChanges(): Promise<void> {
  if (persistenceBusy) { sharedChangePending = true; return; }
  sharedChangePending = false;
  try {
    const current = await load(browserStore);
    if (current.kind !== 'ok') { if (current.kind === 'unreadable') stopUnreadable(current.reason); return; }
    if (!sameSnapshot(current.snapshot, snapshot) || generationOf(current.snapshot) !== generationOf(snapshot) || JSON.stringify(current.pending) !== JSON.stringify(pending)) {
      markStale('別の画面で記録が保存された'); saveView = { kind: 'conflict' }; resetRequest = null; renderAll();
    }
    if (generationOf(snapshot) !== null) { await refreshShared(); renderShared(); renderConflict(); }
  } catch (error) { sharedCaptureError = String(error); renderShared(); }
}

function inputValues(form: HTMLFormElement): { raw: Record<string, string | boolean>; readable: Record<string, string | boolean> } {
  const raw: Record<string, string | boolean> = {};
  const readable: Record<string, string | boolean> = {};
  for (const control of form.querySelectorAll('input, select, textarea')) {
    if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement)) continue;
    if (control.matches(':disabled')) continue;
    const value = control instanceof HTMLInputElement && control.type === 'checkbox' ? control.checked : control.value;
    raw[control.name] = value;
    const label = control.closest('label');
    if (control.name === 'op' || label?.hidden) continue;
    const text = label ? Array.from(label.childNodes).filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent ?? '').join('').trim() : control.name;
    readable[text] = control instanceof HTMLSelectElement ? control.selectedOptions[0]?.textContent ?? control.value : value;
  }
  return { raw, readable };
}

function clearInputFeedback(): void {
  if (saveView.kind !== 'rejected' && saveView.kind !== 'prompt') return;
  saveView = { kind: 'ready' };
  message = null;
  document.querySelector('#input > [role=status]')?.remove();
  renderSave();
}

function showInputError(form: HTMLFormElement, text: string, kind: 'error' | 'prompt' = 'error'): void {
  const root = document.getElementById('input')!;
  root.querySelector('[role=status]')?.remove();
  message = { kind, text };
  const status = h('p', { class: kind === 'error' ? 'error' : '', role: 'status' }, text);
  if (form.isConnected) form.after(status);
  else root.append(status);
}

function showSubmissionError(form: HTMLFormElement, err: unknown): void {
  const text = err instanceof Error ? err.message : String(err);
  const prompt = err instanceof InclusionRequired || err instanceof ConfirmationRequired;
  let rejection = `記録していない：${text}`;
  form.parentElement?.querySelector('[role=status]')?.remove();
  if (err instanceof InclusionRequired) {
    const field = err instanceof MaterialInclusionRequired ? err.field : 'inclusion';
    (form.querySelector(`[name=${field}]`)!.parentElement as HTMLElement).hidden = false;
    rejection = `回答が必要：${text}。選んでからもう一度「記録する」を押す。`;
  } else if (err instanceof ConfirmationRequired) {
    (form.querySelector('[name=confirmed]')!.parentElement as HTMLElement).hidden = false;
    rejection = `確認が必要：${text}${err.kind === 'code' ? supplyRefsText(supply, ledger.masters, err.master) : candidatesText(ledger, err.lots)}。何も保存していない。内容を確かめ、「確認した」に印を付けてからもう一度「記録する」を押す。`;
  }
  showInputError(form, rejection, prompt ? 'prompt' : 'error');
  if (pending === null && !stale && saveView.kind !== 'unreadable' && saveView.kind !== 'replaceUncertain') {
    saveView = { kind: prompt ? 'prompt' : 'rejected', reason: rejection };
    saveError = null;
  }
  renderSave();
}

async function submit(form: HTMLFormElement, answered: boolean, capture: FormCapture): Promise<void> {
  message = null;
  document.querySelector('#input > [role=status]')?.remove();
  let notice: string | null = null;
  const control = (name: string) => form.elements.namedItem(name) as HTMLInputElement | null;
  const v: Values = { text: (name) => control(name)?.value ?? '', checked: (name) => control(name)?.checked ?? false, step: (name) => quantityStepFor(ledger.masters, quantityTargetOf(formValue(form), ledger, supply, name) ?? null) };
  const eventId = capture.opId;
  try {
    if (capture.epoch !== resetEpoch) throw new Error('初期化より前の入力は記録できない。現在の入力欄から記録する');
    if (stale) { saveView = { kind: 'conflict' }; renderSave(); throw new Error('別の画面で記録が保存された。再読込してください'); }
    if (pending !== null) throw new Error('保存中の入力を確かめてから、新しい記録を入力する');
    const values = inputValues(form);
    const scan = capture.code?.evidence();
    values.raw['scan'] = scan === undefined ? '' : JSON.stringify(scan);
    if (scan !== undefined) { values.readable['読取原文'] = scan.raw; values.readable['読取証拠'] = JSON.stringify(scan); }
    // 担当者が一人もいない台帳では、最初の担当者の登録だけを本人の名前で記録する。
    const noActors = Object.keys(ledger.masters.actors).length === 0;
    if (capture.metadata === null && noActors && capture.op !== allOps['masterActor']) throw new Error('最初に担当者（自分の名前）を登録する');
    const actor = noActors && capture.units === null ? v.text('name') : capture.metadata?.actor ?? actorSelect.value;
    if (capture.metadata === null && !noActors && !own(ledger.masters.actors, actor)?.active) throw new Error(`担当者「${actor}」は利用停止中、または登録されていない`);
    const fingerprint = fingerprintOf(capture.op.label, { ...values.raw, actor });
    if (capture.units !== null && capture.metadata !== null) {
      const result = await commit(browserStore, snapshot, { opId: eventId, opLabel: capture.op.label, fingerprint, values: values.readable, actor, startedAt: capture.metadata.recordedAt, savingSince: capture.metadata.recordedAt }, capture.units);
      await applyCommit(result, eventId);
      if (result.kind === 'mismatch') showInputError(form, `記録していない：${result.reason}`);
      renderSave();
      return;
    }
    if (capture.baseRevision !== snapshot.revision) throw new Error('この入力欄より後の記録がある。現在の入力欄から記録する');
    for (const [box, input] of unknownPairs) {
      if (v.checked(box) && v.text(input) !== '') throw new Error('「不明」と値の両方が入っている。どちらかにする');
    }
    for (const select of form.querySelectorAll<HTMLSelectElement>('select[data-required]:not(:disabled)')) {
      if (select.value === '') throw new Error(`${select.dataset['required']}を選ぶ`);
    }
    if (!v.checked('occurredUnknown') && v.text('occurredAt') === '') throw new Error('実際の日時を入力するか、不明を選ぶ');
    capture.metadata ??= { actor, recordedAt: nowIso() };
    if (noActors) capture.metadata.actor = actor;
    const meta: Meta = {
      eventId,
      occurredAt: v.checked('occurredUnknown') ? null : fromLocal(v.text('occurredAt')),
      ...capture.metadata,
      ...(scan === undefined ? {} : { scan }),
    };
    const answer = answered && v.text('inclusion') ? (v.text('inclusion') as Inclusion) : undefined;
    const source = capture.alternative === null ? null : alternativeSourceOf(v);
    const alternativeItems = capture.alternative === 'receive' ? [v.text('item')]
      : capture.alternative === 'start' ? [v.text('item'), ...materialRows.flatMap(i => {
        const id = v.text(`m${i}lot`);
        if (id === '') return [];
        const lot = own(ledger.lots, id);
        if (!lot) throw new Error(`材料の保管単位 ${id} がない`);
        return [lot.item];
      })] : capture.alternative === null ? [] : (() => {
        const lot = own(ledger.lots, v.text('lot'));
        if (!lot) throw new Error('元の資料に対応する保管単位を選ぶ');
        return [lot.item];
      })();
    const staged = source !== null && capture.alternative !== null ? beginAlternativeRecord(ledger, meta, capture.alternative, source, alternativeItems) : ledger;
    const result = capture.op.run({ ledger: staged, supply }, meta, v, answer);
    capture.op.validateBeforeSave?.(form, result.state);
    let before = { ledger, supply };
    const units: UnitState[] = (result.units ?? [result.state]).map(state => {
      const unit = { ...state, conflictReviews: snapshot.conflictReviews, targets: targetsOf(before, state) };
      before = state;
      return unit;
    });
    // 保存層でも拒否するが、そこでは保存の失敗として出るので、入力の誤りとして保存前に知らせる。
    for (const unit of units) requireQuantityTotals(unit.ledger, unit.supply);
    saveView = { kind: 'saving' };
    saveError = null;
    renderSave();
    const saved = await commit(browserStore, snapshot, { opId: eventId, opLabel: capture.op.label, fingerprint, values: { ...values.readable, '記録する人': actor }, actor, startedAt: meta.recordedAt, savingSince: meta.recordedAt }, units);
    const heldBefore = conflict;
    await captureRejectedInput(saved, eventId, units);
    await applyCommit(saved, eventId);
    if (conflict !== heldBefore) renderAll();
    if (saved.kind === 'unreadable') { renderAll(); return; }
    if (saved.kind === 'failed' || saved.kind === 'mismatch' || saved.kind === 'conflict') {
      if (saved.kind !== 'conflict' && liveInput?.form === form) liveInput.unsavedSend = true;
      showInputError(form, saved.kind === 'failed' ? `保存できなかった。${retryBeforeReload}理由：${saved.reason}` : saved.kind === 'mismatch' ? `記録していない：${saved.reason}` : '別の画面で記録が保存された。再読込してください');
      renderSave();
      return;
    }
    capture.units = units;
    notice = [result.notice, result.hint].filter(Boolean).join('。') || null;
  } catch (err) {
    showSubmissionError(form, err);
    return;
  }
  const review = savedReview(saveView);
  const recordedLot = currentTarget?.kind === 'lot' ? own(ledger.lots, currentTarget.id) : undefined;
  const remaining = recordedLot === undefined ? '' : `。${recordedLot.id}：${quantityText(recordedLot.quantity, recordedLot.unit)}`;
  message = pending === null && !stale ? { kind: 'ok', text: `記録した（操作${eventId}）${review ? `。${review}` : ''}${notice ? `。${notice}` : ''}${remaining}` } : null;
  // 削除・利用停止・取消のように記録で対象が条件を外れたら、固定を解いて結果の文を出せる入力へ戻す。
  // 保管単位は使い切っても詳細から別の操作へ移れるよう、固定を残して理由を出す。
  if (message?.kind === 'ok' && currentTarget !== undefined && currentTarget.kind !== 'lot' && !targetFits(currentTarget)) currentTarget = undefined;
  renderAll();
}

const targetOrigin = { lot: '詳細', template: 'セット', master: '登録情報', request: '選んだ依頼', event: '選んだ記録', issue: '選んだ確認事項', case: '案件・用途の詳細', need: '案件・用途の詳細' } as const;

// 工程を一つ進めるたびにIDを考えさせない。候補は書き換えてよい。
const childIdOps: ReadonlySet<string> = new Set(['split', 'splitMove', 'openBox', 'hold', 'finish', 'inspect', 'toNext', 'stageFix', 'reworkBegin', 'transfer', 'surplusAllocate']);
const newIdOps: ReadonlySet<string> = new Set(['register', 'start', 'recipeStart', 'receive']);

function suggestNewId(form: HTMLFormElement): void {
  const id = form.elements.namedItem('newId');
  if (id instanceof HTMLInputElement && id.value === '') id.value = nextLotId(ledger.lots);
}

function suggestSplitId(form: HTMLFormElement): void {
  const child = form.elements.namedItem('childId');
  const source = form.elements.namedItem('lot');
  if (!(child instanceof HTMLInputElement) || !(source instanceof HTMLInputElement || source instanceof HTMLSelectElement)) return;
  let suggested = nextSplitId(ledger.lots, source.value);
  child.value = suggested;
  source.addEventListener('change', () => {
    if (child.value !== suggested) return;
    suggested = nextSplitId(ledger.lots, source.value);
    child.value = suggested;
  });
}

// 「入れる」：IDは採番して隠し、所属は共通在庫に固定し、作業の状態と工程は出さない（作業なしになる）。
function simpleRegister(form: HTMLFormElement): void {
  const id = form.elements.namedItem('newId') as HTMLInputElement;
  id.value = nextLotId(ledger.lots);
  id.closest('label')!.hidden = true;
  fixSubject(form, 'project', 'common');
  for (const name of ['stage', 'process']) (form.elements.namedItem(name) as HTMLSelectElement).closest('label')!.hidden = true;
}

function fixTarget(form: HTMLFormElement, op: UiOp, target: OperationTarget): void {
  if (target.kind === 'case') {
    if (op.caseSubject !== undefined) fixSubject(form, op.caseSubject.field, target.id);
    return;
  }
  const subject = op.subject;
  if (subject?.kind !== target.kind) return;
  if ('prepare' in subject) subject.prepare?.(form, target.id);
  fixSubject(form, subject.field, target.id);
  if (target.kind === 'lot') {
    // 一覧で別の現物を見ても、確定するのは入力開始時に固定した現物。
    const lot = own(ledger.lots, target.id)!;
    const item = itemWithRef(ledger.masters, lot.item);
    const place = placeName(ledger.masters, lot.location);
    const submit = form.querySelector('button[type=submit]')!;
    submit.setAttribute('aria-describedby', 'submit-target');
    const summary = h('strong', { id: 'submit-target', 'data-submit-target': '' });
    const describe = () => {
      const value = form.elements.namedItem('value'), to = form.elements.namedItem('location');
      const amount = value instanceof HTMLInputElement && value.value !== '' ? `／${value.value}${lot.unit}` : '';
      const destination = to instanceof HTMLSelectElement && to.value !== '' ? `→${to.selectedOptions[0]!.text}` : '';
      summary.textContent = `${op.label}の対象：${item}／${place}／${lot.id}${amount}${destination}`;
    };
    describe();
    form.addEventListener('input', describe);
    form.addEventListener('change', describe);
    submit.before(summary);
  }
}

function targetFits(target: OperationTarget): boolean {
  const subject = allOps[currentOp]?.subject;
  switch (target.kind) {
    case 'template':
      return own(supply.receiptTemplates, target.id) !== undefined;
    case 'lot': {
      const lot = own(ledger.lots, target.id);
      return subject?.kind === 'lot' && lot !== undefined && subject.accepts(lot);
    }
    case 'master': {
      const master = masterOf(ledger.masters, target.id);
      return subject?.kind === 'master' && master !== undefined && subject.accepts(master);
    }
    case 'request': {
      const request = own(supply.requests, target.id);
      return subject?.kind === 'request' && request !== undefined && subject.accepts(request);
    }
    case 'event': {
      const event = ledger.history.find((e) => e.eventId === target.id);
      return subject?.kind === 'event' && event !== undefined && subject.accepts(event);
    }
    case 'issue': {
      const issue = own(ledger.issues, target.id);
      return subject?.kind === 'issue' && issue !== undefined && subject.accepts(issue);
    }
    case 'case': {
      const project = own(ledger.masters.cases, target.id), caseSubject = allOps[currentOp]?.caseSubject;
      return caseSubject !== undefined && project !== undefined && caseSubject.accepts(project);
    }
    case 'need': {
      const need = own(supply.needs, target.id);
      return subject?.kind === 'need' && need !== undefined && subject.accepts(need);
    }
  }
}

function filteredLots(): Lot[] {
  return activeLots().filter(
    (l) =>
      (!filter.item || l.item === filter.item) &&
      (!filter.project || projectKey(l.project) === filter.project) &&
      (!filter.location || l.location === filter.location),
  );
}

function renderList(): void {
  const root = section('list');
  const filterSelect = (key: keyof typeof filter, label: string, options: [string, string][]) => {
    const node = selectField(`f-${key}`, label, [['', 'すべて'], ...options], filter[key]);
    node.addEventListener('change', (e) => {
      filter[key] = (e.target as HTMLSelectElement).value;
      renderList();
    });
    return node;
  };
  const simple = mode === 'simple';
  if (simple) {
    const put = h('button', { type: 'button', class: 'big' }, '入れる');
    // 既に「入れる」を開いていると切り替えが起きないので、入力欄へは常に移す。
    put.addEventListener('click', () => { switchOperation('register', null); if (currentOp === 'register') focusInput(); });
    root.append(put);
  }
  root.append(
    h(
      'div',
      { class: 'filters' },
      filterSelect('item', '品目', Object.values(ledger.masters.items).map((i) => [i.id, itemNameText(ledger.masters, i.id)])),
      ...simple ? [] : [filterSelect('project', '案件・用途', [...Object.values(ledger.masters.cases).map((c): Project => ({ kind: 'case', id: c.id })), { kind: 'common' } as const, { kind: 'unassigned' } as const].map((p) => [projectKey(p), projectText(ledger.masters, p)]))],
      filterSelect('location', '場所', Object.values(ledger.masters.locations).map((l) => [l.id, `${l.name}（${l.code}）${l.active ? '' : '（利用停止）'}`])),
    ),
  );
  const lots = filteredLots();
  root.append(renderTotals(lots));
  // 簡単操作モードでは、使い切って数が0と分かっている物を畳む。だいたい・中身未確認・数が不明・確認事項あり・選択中の物は畳まない。記録は変えない。
  const empty = simple ? lots.filter((l) => l.id !== selectedLot && knownZero(l.quantity) && openIssuesOf(ledger, l.id).length === 0) : [];
  if (empty.length > 0) {
    const toggle = checkField('show-empty-lots', `数が0の保管単位も表示（${empty.length}件）`);
    const box = toggle.querySelector('input')!;
    box.checked = showEmptyLots;
    box.addEventListener('change', () => { showEmptyLots = box.checked; renderList(); });
    root.append(toggle);
  }
  const listed = showEmptyLots ? lots : lots.filter((l) => !empty.includes(l));
  // 簡単操作モードは所属と作業の状態を変えないので、その列を出さない。値は詳細に残る。
  const shown = (column: string) => !simple || (column !== '案件・用途' && column !== '作業の状態');
  const table = h(
    'table',
    { 'aria-label': '在庫の保管単位' },
    h('thead', {}, h('tr', {}, ...['ID', '品目', '案件・用途', '場所', '記録上の数と根拠', '取り分けた理由', '作業の状態', '最後に数えた数', '最終記録更新', '確認が必要'].filter(shown).map((t) => h('th', {}, t)))),
  );
  const body = h('tbody');
  for (const lot of listed) {
    const issues = openIssuesOf(ledger, lot.id);
    body.append(
      h(
        'tr',
        { class: lot.id === selectedLot ? 'selected' : '', 'data-lot': lot.id },
        h('td', {}, lotButton(lot.id)),
        h('td', {}, itemWithRef(ledger.masters, lot.item)),
        ...simple ? [] : [h('td', {}, projectText(ledger.masters, lot.project))],
        h('td', {}, placeName(ledger.masters, lot.location)),
        h('td', {}, quantityText(lot.quantity, lot.unit)),
        h('td', {}, holdsText(lot)),
        ...simple ? [] : [h('td', {}, stageText(lot.stage, id => processRef(ledger.masters, id)))],
        h('td', {}, lastCountText(ledger, lot)),
        h('td', {}, jst(lastUpdatedOf(ledger, lot.id))),
        h('td', issues.length ? { class: 'warn' } : {}, issues.length ? `確認が必要 ${issues.length}件` : 'なし'),
      ),
    );
  }
  table.append(body);
  root.append(lots.length ? table : h('p', {}, '該当する保管単位はない（0個ではなく、記録がない）'));
  wrapTables(root);
}

function renderTotals(lots: Lot[]): HTMLElement {
  const list = h('ul', { 'aria-label': '絞り込んだ範囲の集計' });
  for (const t of totalsOf(ledger, lots)) {
    const text = totalsText(ledger.masters, t), props = t.issueCount ? { class: 'warn' } : {};
    if (mode !== 'simple') { list.append(h('li', props, text)); continue; }
    // 簡単操作モードは品目の集計から入り、押すとその品目の保管単位に絞る。
    const open = h('button', { type: 'button', class: 'link' }, text);
    open.addEventListener('click', () => { filter.item = t.item; renderList(); });
    list.append(h('li', props, open));
  }
  return list;
}

function lotButton(id: string): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'link' }, id);
  b.addEventListener('click', () => {
    selectedLot = id;
    renderViews();
    navigation.select({ kind: 'detail' });
  });
  return b;
}

function renderDetail(): void {
  const root = section('detail');
  const targets = createHistoryTargetCollector({ ledger, supply });
  const lot = selectedLot ? ledger.lots[selectedLot] : undefined;
  if (!lot) {
    root.append(h('p', {}, '在庫一覧のIDを選ぶと、根拠と履歴を表示する。'));
    return;
  }
  const mergedFrom = Object.values(ledger.lots).filter((l) => l.mergedInto === lot.id);
  const children = Object.values(ledger.lots).filter((l) => l.splitFrom === lot.id);
  const issues = openIssuesOf(ledger, lot.id);
  const inputLot = liveInput !== null && currentTarget?.kind === 'lot' && currentTarget.id !== lot.id ? own(ledger.lots, currentTarget.id) : undefined;
  if (inputLot !== undefined) root.append(h('p', { class: 'notice' }, `閲覧中。入力中の${allOps[currentOp]?.label ?? '操作'}の対象は${inputLot.id}（${placeName(ledger.masters, inputLot.location)}）のまま`));
  const row = (term: string, ...desc: Child[]) => [h('dt', {}, term), h('dd', {}, ...desc)];
  const actions = Object.entries(visibleOps()).filter(([, op]) => op.subject?.kind === 'lot' && op.subject.accepts(lot));
  if (actions.length > 0) {
    const primary = ['use', 'move', 'split', 'recount'];
    const button = ([key, op]: [string, UiOp]) => {
      const node = h('button', { type: 'button', 'data-op': key }, op.label);
      node.addEventListener('click', () => switchOperation(key, { kind: 'lot', id: lot.id }));
      return node;
    };
    root.append(h('div', { 'aria-label': 'この保管単位にできる操作' },
      ...primary.flatMap(key => actions.filter(([candidate]) => candidate === key)).map(button),
      otherOperations(actions.filter(([key]) => !primary.includes(key)).map(button))));
  }
  root.append(
    h(
      'dl',
      { 'aria-label': `保管単位${lot.id}` },
      ...row('ID', lot.id),
      ...row('品目・単位', `${itemWithRef(ledger.masters, lot.item)}・${lot.unit}`),
      ...row('案件・用途', projectText(ledger.masters, lot.project)),
      ...row('場所', placeName(ledger.masters, lot.location)),
      ...row('現在の記録上の数', quantityText(lot.quantity, lot.unit)),
      ...row('最後に数えた数', lastCountText(ledger, lot)),
      ...row('取り分けた理由', holdsText(lot)),
      ...row('作業の状態', stageText(lot.stage, id => processRef(ledger.masters, id))),
      ...row('最終記録更新', jst(lastUpdatedOf(ledger, lot.id))),
      ...row('分割元', lot.splitFrom ? lotButton(lot.splitFrom) : 'なし'),
      ...row('分けた先', ...(children.length ? children.map((c) => lotButton(c.id)) : ['なし'])),
      ...row('統合先', lot.mergedInto ? lotButton(lot.mergedInto) : 'なし（集計の対象）'),
      ...row('統合元', ...(mergedFrom.length ? mergedFrom.map((c) => lotButton(c.id)) : ['なし'])),
    ),
  );
  if (lot.quantity.kind === 'known' && lot.quantity.computed) {
    root.append(h('p', {}, '現在の記録上の数は計算値で、この数を数えたわけではない。'));
  }
  if (issues.length) {
    root.append(h('p', { class: 'warn' }, `確認が必要 ${issues.length}件：${issues.map((i) => `${i.id}（${issueLabel[i.reason]}）`).join('、')}。記録上の数は直前の適用済みの値。`));
  }
  const materials = materialsOf(ledger, lot);
  if (materials !== null) {
    root.append(
      h('h3', {}, '作業の開始に使った材料の使用記録'),
      materials.length ? h('ul', {}, ...materials.map((e) => h('li', {}, `${e.eventId}　${eventText(ledger, e, targets)}`))) : h('p', {}, '対応付けた使用記録はない'),
    );
  }
  const reworks = reworkHistoryOf(ledger, lot);
  if (reworks.length > 0) root.append(h('h3', {}, 'やり直し・修理と部品処置（元の作業の開始材料と別）'), historyList(reworks, targets));
  root.append(h('h3', {}, '元記録（記録上の数の計算に使った記録）'), h('ul', {}, ...lot.quantity.terms.map((t) => h('li', {}, termText(t, lot.unit)))));
  root.append(h('h3', {}, 'この保管単位の履歴'), historyList(eventsOf(ledger, lot.id), targets));
  root.append(lotEvidencePanel(ledger, supply, lot.id));
}

function historyList(events: readonly LedgerEvent[], targets: HistoryTargetCollector = createHistoryTargetCollector({ ledger, supply }), pick?: (id: string) => void): HTMLElement {
  const list = h('ol', { reversed: '' });
  for (const e of [...events].reverse()) {
    const corrected = occurredAtOf(ledger, e.eventId) !== e.occurredAt ? `（訂正前 ${jst(e.occurredAt)}）` : '';
    let id: Child = e.eventId;
    if (pick !== undefined) {
      id = h('button', { type: 'button', class: 'link' }, e.eventId);
      id.addEventListener('click', () => pick(e.eventId));
    }
    list.append(
      h('li', {}, id, `　発生 ${jst(occurredAtOf(ledger, e.eventId))}${corrected}　記録 ${jst(e.recordedAt)}　担当 ${e.actor}　${eventText(ledger, e, targets)}`),
    );
  }
  return list;
}

function issueButton(id: string): HTMLButtonElement {
  const node = h('button', { type: 'button', class: 'link' }, id);
  node.addEventListener('click', () => {
    selectedIssue = id;
    renderIssues();
    document.getElementById('issue-selected-h')!.focus();
  });
  return node;
}

function renderIssues(): void {
  const root = section('issues');
  const targets = createHistoryTargetCollector({ ledger, supply });
  const all = Object.values(ledger.issues);
  const unknownAt = pending === null ? null : unknownSinceOf(pending);
  if (all.length === 0 && unknownAt === null && snapshot.saveChecks.length === 0) {
    root.append(h('p', {}, '確認事項はない'));
    return;
  }
  const selected = own(ledger.issues, selectedIssue);
  const actions = selected === undefined ? [] : Object.entries(visibleOps()).filter(([, op]) => op.subject?.kind === 'issue' && op.subject.accepts(selected));
  if (selected !== undefined) root.append(
    h('h3', { id: 'issue-selected-h', tabindex: '-1' }, '選んだ確認事項'),
    h('p', {}, `${selected.id}：${issueLabel[selected.reason]}（${selected.lotId ?? '対象なし'}）`),
    actions.length === 0 ? h('p', {}, 'この確認事項にできる操作はない') : h('div', { role: 'group', 'aria-label': 'この確認事項にできる操作' }, ...actions.map(([key, op]) => {
      const node = h('button', { type: 'button', 'data-op': key }, op.label);
      node.addEventListener('click', () => switchOperation(key, { kind: 'issue', id: selected.id }));
      return node;
    })),
  );
  const table = h('table', { 'aria-label': '確認事項' }, h('thead', {}, h('tr', {}, ...['ID', '状態', '理由', '対象', '照合する内容・操作', '解消結果'].map((t) => h('th', {}, t)))));
  const body = h('tbody');
  for (const issue of [...all].sort((a, b) => Number(a.resolution !== null) - Number(b.resolution !== null))) {
    const origin = originOf(ledger, issue.id);
    const r = issue.resolution;
    body.append(
      h(
        'tr',
        { 'data-issue': issue.id },
        h('td', {}, issueButton(issue.id)),
        h('td', r ? {} : { class: 'warn' }, r ? '解消済み' : '確認が必要（未解決）'),
        h('td', {}, issueLabel[issue.reason]),
        h('td', {}, issue.lotId ? lotButton(issue.lotId) : '対象なし（仮の記録）'),
        h('td', {}, origin ? eventText(ledger, origin, targets) : ''),
        h('td', {}, r ? `${r.outcome === 'apply' ? '適用' : '閉じた'}（${r.actor}、${jst(occurredAtOf(ledger, r.eventId))}、操作${r.eventId}）` : '未解決'),
      ),
    );
  }
  if (pending !== null && unknownAt !== null) {
    body.append(h('tr', { 'data-save-issue': pending.opId },
      h('td', {}, pending.opId), h('td', { class: 'warn' }, '確認が必要（未解決）'), h('td', {}, '保存結果不明'),
      h('td', {}, [...new Set(pending.units.flatMap(unit => unit.targets))].map(targetLabel).join('、')),
      h('td', {}, `${pending.opLabel}（操作ID：${pending.opId}）。担当 ${pending.actor}、開始 ${jst(unknownAt)}。保存されたかは照会で確認する`),
      h('td', {}, '未解決。保存の状態から照会・再試行・取りやめ')));
  }
  const outcomeText = { saved: '保存済みだった', retried: '再試行で保存した', remainderAbandoned: '未保存の残りを取りやめた', abandoned: '未保存のまま取りやめた' };
  for (const check of snapshot.saveChecks) {
    body.append(h('tr', { 'data-save-issue': check.opId },
      h('td', {}, check.opId), h('td', {}, '解消済み'), h('td', {}, '保存結果不明'),
      h('td', {}, `保存済み：${check.savedTargets.map(targetLabel).join('、') || 'なし'}／未保存：${check.unsavedTargets.map(targetLabel).join('、') || 'なし'}`),
      h('td', {}, `${check.opLabel}（操作ID：${check.opId}）、開始 ${jst(check.openedAt)}`),
      h('td', {}, `${outcomeText[check.resolution.outcome]}（確認者 ${check.resolution.actor}、確認日時 ${jst(check.resolution.at)}）`)));
  }
  table.append(body);
  root.append(table);
  wrapTables(root);
}

// 工程ごとの工程内・完成（渡す前）と、履歴から求めた累計を分けて示す（MFG-01b）。中断台数は工程内数の内数として書く（11章）。
function renderProduction(): void {
  const root = section('production');
  const groups = productionGroupsOf(ledger);
  const stops = Object.values(ledger.stops);
  if (groups.length === 0 && stops.length === 0) {
    root.append(h('p', {}, '工程内の仕掛品と作業の中断はない'));
    return;
  }
  const list = h('ul', { 'aria-label': '工程ごとの数' });
  for (const g of groups) {
    const p = productionOf(ledger, g.process, g.item, g.unit, g.project);
    const stopped = stops
      .filter((s) => s.resumedBy === null && s.process === g.process && s.item === g.item && s.unit === g.unit && projectKey(s.project) === projectKey(g.project))
      .map((s) => {
        const excess = stopExcessOf(ledger, s);
        return `中断${s.id} ${affectedText(s.affected, g.unit)}${excess ? `（警告：中断した数${excess.affected}が工程内数${excess.total}を超えている。中断した数を更新する）` : ''}`;
      });
    // 保留した位置の変更は親から減らさず子だけを作るので、集計の数は直前の適用済みの値。確定した数として断定しない（04章・DESIGN_NOTES）。
    const issueCount = productionIssuesOf(ledger, g).length;
    const returned = p.returned.kind === 'known' && p.returned.numeric.value === 0 ? '' : `／訂正で工程内へ戻した数 ${cumulativeText(p.returned, g.unit)}（完了累計から引かない）`;
    list.append(
      h(
        'li',
        issueCount ? { class: 'warn' } : {},
        `工程${processRef(ledger.masters, g.process)}・品目${itemRef(ledger.masters, g.item)}（${g.unit}）・${projectText(ledger.masters, g.project)}：工程内 ${quantityText(p.inProcess, g.unit)}` +
          `（作業中 ${quantityText(p.working, g.unit)}、確認待ち ${quantityText(p.inspecting, g.unit)}）` +
          `${stopped.length ? `、うち ${stopped.join('、')}` : ''}` +
          `／完成（渡す前） ${quantityText(p.awaitingHandover, g.unit)}／工程完了累計 ${cumulativeText(p.completed, g.unit)}／やり直し・修理開始累計 ${cumulativeText(p.reworkStarted, g.unit)}（現在の現物数には足さない）／引渡済み累計 ${cumulativeText(p.handedOver, g.unit)}${returned}${issueCount ? `。確認が必要 ${issueCount}件：この数を確定した製造の数として断定しない` : ''}`,
      ),
    );
  }
  root.append(list);
  if (stops.length) {
    root.append(
      h('h3', {}, '中断'),
      h(
        'ul',
        { 'aria-label': '中断の記録' },
        ...stops.map((s) => h('li', {}, `${s.id}：${stopText(ledger.masters, s)}。${s.resumedBy ? `作業の再開済み（操作${s.resumedBy}）` : '中断中'}`)),
      ),
    );
  }
}

// 見るだけの操作では入力欄を作り直さない。包含の回答を求めている途中でも、入力を残したまま根拠を確かめられる（AT-22）。
function renderViews(): void {
  // 初期化・復元のあとは同じ操作IDが再び使われるので、前の台帳で選んだ依頼・記録・確認事項を引き継がない。
  if (selectionEpoch !== resetEpoch) {
    selectionEpoch = resetEpoch;
    selectedRequest = selectedEvent = selectedIssue = '';
  }
  const last = lastRecordedAt();
  document.getElementById('updated')!.textContent = `最終記録更新：${last ? jst(last) : 'なし'}`;
  renderList();
  renderProduction();
  renderDetail();
  renderIssues();
  supplyForecast.update(ledger, supply);
  renderRequests();
  renderCase();
  renderFollowup();
  // 簡単操作モードには不足・依頼の行き先がないので、補充の確認を在庫の隣へ移す。
  const consumables = document.getElementById('consumables')!;
  document.getElementById(mode === 'simple' ? 'list' : 'followup')!.after(consumables);
  consumables.hidden = mode === 'simple' && consumablesOf(ledger.masters).length === 0;
  renderConsumables(ctx);
  renderMasters();
  renderSets();
  renderHistory();
  wrapTables(appRoot);
  syncNavigation();
}

function wrapTables(root: HTMLElement): void {
  for (const table of root.querySelectorAll('table')) {
    if (table.parentElement?.classList.contains('table-scroll')) continue;
    const wrapper = h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': `${table.getAttribute('aria-label') ?? '表'}（横スクロール）` });
    table.before(wrapper);
    wrapper.append(table);
  }
}

function syncNavigation(): void {
  navigation.setIssueCount(openIssues(ledger).length + (pending !== null && unknownSinceOf(pending) !== null ? 1 : 0));
  navigation.setReadable(saveView.kind !== 'unreadable');
}

// 元入力はタブ内に保持し、回収を有効にした保存先では共有退避にも控える。
const draftSource = (): Storage => window.sessionStorage;
// unsavedSend：このフォームの送信が未保存で戻った（failed・外部更新のないmismatch）。後の外部更新で退避するとき、送信前の入力と区別する。
type LiveInput = { form: HTMLFormElement; capture: FormCapture; initial: ConflictField[]; initialActor: string; initialOccurredAt: string | null; baseLastWriter: string; generation: string | null; unsavedSend?: true };
let liveInput: LiveInput | null = null;
let heldForm: HTMLFormElement | null = null;
let conflict: PanelState | null = null;
let conflictRaw: string | null = null;
let sharedRows: ArchiveRow[] = [];
let sharedSelected: ArchiveRow | null = null;
let sharedCaptureBusy = false;
let sharedCaptureError: string | null = null;
let sharedRefreshEpoch = 0;

async function refreshShared(): Promise<void> {
  const epoch = ++sharedRefreshEpoch, before = snapshot, shown = conflict, raw = conflictRaw, generation = generationOf(before);
  if (generation === null) return;
  const current = () => epoch === sharedRefreshEpoch && before === snapshot && generation === generationOf(snapshot) && shown === conflict && raw === conflictRaw;
  const rows = await recoveryRows(repository());
  if (!current()) return;
  sharedRows = rows;
  sharedSelected = raw === null ? null : sharedRows.find(row => row.key === sharedSelected?.key) ?? null;
  if (raw !== null && shown?.kind === 'unresolved') {
    const key = identityKey(await openEntry(raw));
    if (!current()) return;
    sharedSelected = sharedRows.find(row => row.key === key) ?? null;
    // 旧世代の原文は共有先から全文を読み戻せた場合だけ参照用の一覧に移す。
    if (!stale && pending === null && sharedSelected?.kind === 'valid' && sharedSelected.entry.kind === 'open'
      && sharedSelected.entry.generation !== generation && sharedSelected.entry.raw === raw) {
      const done = clearDraft(draftSource, shown.draft.reviewId, raw);
      if (done.kind !== 'cleared') sharedCaptureError = done.reason;
      else { conflict = null; conflictRaw = null; sharedSelected = null; }
      return;
    }
    if (sharedSelected?.kind === 'valid' && sharedSelected.entry.kind === 'terminal') {
      const terminal = sharedSelected.entry;
      const review = before.conflictReviews.find(review => review.reviewId === terminal.reviewId);
      const matches = review !== undefined && await hashText(canonical(review)) === terminal.proof;
      if (!current()) return;
      const done = clearDraft(draftSource, shown.draft.reviewId, raw);
      if (done.kind !== 'cleared') sharedCaptureError = done.reason;
      else if (terminal.disposition === 'withdraw' || !matches) {
        conflict = null; conflictRaw = null; withdrawnNotice = 'この元入力には保存済みの解消・取下げ記録があります。未解消として再表示しません。';
      }
    }
  }
}
async function archiveLocalDraft(raw: string): Promise<void> {
  if (generationOf(snapshot) === null || sharedCaptureBusy) return;
  sharedCaptureBusy = true; sharedCaptureError = null;
  try {
    for (let attempt = 0; ; attempt++) {
      try { await captureShared(repository(), raw); break; }
      catch (error) { if (attempt === 1) throw error; }
    }
  } catch (error) { sharedCaptureError = `共有退避に保存できません。タブを閉じず原文を控えてください：${error instanceof Error ? error.message : String(error)}`; }
  finally {
    try { await refreshShared(); } catch (error) { sharedCaptureError = String(error); }
    sharedCaptureBusy = false; renderShared(); renderConflict();
  }
}
function renderShared(): void {
  document.getElementById('shared-recovery')?.remove();
  const generation = generationOf(snapshot);
  document.getElementById('shared-enable')!.hidden = generation !== null;
  document.getElementById('shared-status')!.textContent = generation === null ? 'タブ終了後の入力回収：未有効' : 'タブ終了後の入力回収：有効';
  if (generation === null) return;
  const panel = sharedRecoveryPanel(sharedRows, generation, {
    export: row => download(`fuzzy-stock_競合原文_${Date.now()}.json`, row.kind === 'valid' && row.entry.kind === 'open' ? row.entry.raw : row.encoded, 'application/json'),
    select: row => {
      if (row.kind !== 'valid' || row.entry.kind !== 'open' || row.draft === null) return;
      const local = readDraft(draftSource);
      if (hasEditedLiveInput() || conflict?.kind === 'saveFailed' || conflict?.kind === 'unreadable' || local.kind === 'unreadable' || (local.kind === 'ready' && local.raw !== row.entry.raw)) {
        sharedCaptureError = 'この画面に残っている入力・退避を先に確認してください。回収する元入力へ切り替えていません'; renderShared(); return;
      }
      if (conflictRaw !== null && conflictRaw !== row.entry.raw && conflict?.kind !== 'resolved') { sharedCaptureError = '現在表示中の元入力を先に照合してください'; renderShared(); return; }
      conflict = { kind: 'unresolved', draft: row.draft }; conflictRaw = row.entry.raw; sharedSelected = row; resetConflictInput(); renderAll();
    },
    withdraw: (row, copied) => { void guarded(async () => {
      const shown = conflict;
      if (!actorSelect.value) { sharedCaptureError = '取り下げる前に担当者を登録して選んでください'; renderShared(); return; }
      try { await withdrawShared(repository(), snapshot, row, copied, actorSelect.value, nowIso(), generation); await refreshShared(); if (conflict !== shown) renderAll(); else { renderShared(); renderConflict(); } }
      catch (error) { sharedCaptureError = `取り下げていません：${error instanceof Error ? error.message : String(error)}`; renderShared(); }
    }); },
  });
  if (sharedCaptureBusy) panel.append(h('p', {}, '元入力を共有退避に保存しています。'));
  if (sharedCaptureError !== null) {
    panel.append(h('p', { class: 'error' }, sharedCaptureError));
    if (conflictRaw !== null) {
      const retryCapture = h('button', { type: 'button' }, '共有退避を再試行する');
      retryCapture.addEventListener('click', () => { if (conflictRaw !== null) void archiveLocalDraft(conflictRaw); });
      panel.append(retryCapture);
    }
  }
  document.getElementById('conflict')!.before(panel);
}
let conflictCopied = false;
let conflictConfirmed: ConfirmationBasis | null = null;
let conflictDecision: Decision = { outcome: null, reason: '', actor: '' };
let conflictBusy = false;
let conflictMessage: string | null = null;
// 直前の照合結果の保存がnative容量不足で失敗し、未保存と確かめた候補の基準。このタブのメモリにだけ持ち、再読込で消える。
let quotaFailure: ConfirmationBasis | null = null;
// 「共有の照合記録を残さずに取り下げる」を確認した時点の退避の原文・写し・世代。実行時に同じであることを要求する。
let withdrawFixed: { raw: string; reviewId: string; snapshotKey: string; epoch: number; offered: 'budget' | 'quota' } | null = null;
let withdrawnNotice: string | null = null;
const snapshotIds = new WeakMap<Snapshot, number>();
let snapshotCount = 0;
// 写し全体の変更を、オブジェクトの同一性で表す。読み直しで別の写しになれば確認は失効する（安全側）。
function snapshotKey(): string {
  let id = snapshotIds.get(snapshot);
  if (id === undefined) { id = ++snapshotCount; snapshotIds.set(snapshot, id); }
  return `${id}:${snapshot.revision}:${snapshot.lastWriter}`;
}

function controlsOf(form: HTMLFormElement, code: CodeInput | null): ControlLike[] {
  const controls: ControlLike[] = [];
  for (const control of form.querySelectorAll('input, select, textarea')) {
    if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement)) continue;
    if (control instanceof HTMLInputElement && (['submit', 'button', 'reset'].includes(control.type) || (control.type === 'hidden' && !control.dataset['conflictLabel']))) continue;
    const label = control.closest('label');
    if (label?.hidden) continue;
    const labelText = control.dataset['conflictLabel'] ?? (label === null ? '' : Array.from(label.childNodes).filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent ?? '').join('').trim());
    const files = control instanceof HTMLInputElement && control.type === 'file' ? Array.from(control.files ?? [], file => file.name) : [];
    controls.push({ type: control.type, name: control.name, label: labelText, value: control.value,
      checked: control instanceof HTMLInputElement && control.type === 'checkbox' ? control.checked : false,
      selectedText: control instanceof HTMLSelectElement ? control.selectedOptions[0]?.textContent ?? control.value : '',
      fileNames: files, readState: readStateOf(control, files.length) });
  }
  // フォームの外にあるコード入力補助の読取原文も、変更の判定と参照資料に含める。
  const codeInputs = code?.reference() ?? { raw: '', query: '', target: '' };
  if (code !== null) {
    controls.push({ type: 'text', name: 'codeRaw', label: 'コード入力補助の読取原文', value: codeInputs.raw, checked: false, selectedText: '', fileNames: [], readState: 'unread' });
    controls.push({ type: 'text', name: 'codeQuery', label: 'コード入力補助の検索語', value: codeInputs.query, checked: false, selectedText: '', fileNames: [], readState: 'unread' });
    controls.push({ type: 'text', name: 'codeTarget', label: 'コード入力補助の入力先の選択', value: codeInputs.target, checked: false, selectedText: '', fileNames: [], readState: 'unread' });
  }
  return controls;
}
// ファイルの読取状態は、読取を行う部品が欄に記録した値を使う。選択だけで原文が空なら、読み終えていない扱い。
function readStateOf(control: HTMLElement, count: number): ControlLike['readState'] {
  const state = control.dataset['readState'];
  if (count === 0) return 'unread';
  return state === 'read' || state === 'failed' || state === 'reading' ? state : 'reading';
}
function occurredOf(form: HTMLFormElement): string | null {
  const unknown = form.elements.namedItem('occurredUnknown');
  const entered = (form.elements.namedItem('occurredAt') as HTMLInputElement | null)?.value ?? '';
  return (unknown instanceof HTMLInputElement && unknown.checked) || entered === '' ? null : fromLocal(entered);
}
function evidenceOf(live: LiveInput): ConflictEvidence[] {
  const evidence: ConflictEvidence[] = [];
  for (const input of live.form.querySelectorAll<HTMLInputElement>('input[name=needRaw]')) if (input.value !== '') evidence.push({ kind: 'needRaw', raw: input.value });
  // 採用済みで対象の確認前の証拠も、参照用に残す（送信用のevidenceは確認前に例外を投げる）。
  const scan = live.capture.code?.reference().adopted;
  if (scan !== undefined) evidence.push({ kind: 'scan', raw: JSON.stringify(scan) });
  return evidence;
}

// 外部の更新を検出して記録を止める（stale）前に、変更のある入力を捕捉する。再描画がフォームを消す前に必ず通す。
function markStale(reason: string): void {
  clearExportNotice();
  captureLiveInput({ kind: 'unsent' }, reason);
  // 更新前の入力結果を消す。以降の通知では、古い入力を拒否した結果を保持する。
  if (!stale) message = null;
  stale = true;
}

function hasEditedLiveInput(): boolean {
  const live = liveInput;
  return live !== null && live.form.isConnected && (JSON.stringify(fieldsOf(controlsOf(live.form, live.capture.code))) !== JSON.stringify(live.initial)
    || live.initialActor !== actorSelect.value || live.initialOccurredAt !== occurredOf(live.form));
}

function holdForm(form: HTMLFormElement): void {
  for (const control of form.querySelectorAll('input, select, textarea, button')) (control as HTMLInputElement).disabled = true;
  heldForm = form;
}

function templateNeedsPreflight(form: HTMLFormElement | null, after: { ledger: Ledger; supply: typeof supply }): void {
  const live = liveInput;
  if (live === null || live.form !== form) throw new Error('現在の入力欄からプレビューし直してください');
  const eventId = nextOpIdOf(snapshot);
  const source = liveCaptureSource(live, { kind: 'rejected', opId: eventId, attemptedAt: nowIso(), reason: 'snapshotChanged' }, '保存前に更新競合を検出', targetsOf({ ledger, supply }, after));
  const made = captureDraft(source, () => crypto.randomUUID());
  if (made.kind !== 'captured') throw new Error(made.kind === 'kept' ? made.reason : '入力を確認してください');
  requireTemplateNeedCaptureCapacity(made.draft, generationOf(snapshot) ?? 'legacy/unknown', eventId);
}

function liveCaptureSource(live: LiveInput, origin: ConflictOrigin, reason: string, targets: readonly string[]): CaptureSource {
  const rejected = origin.kind === 'rejected';
  return { initial: live.initial, fields: fieldsOf(controlsOf(live.form, live.capture.code)), initialActor: live.initialActor, actor: actorSelect.value,
    initialOccurredAt: live.initialOccurredAt, occurredAt: occurredOf(live.form), origin, opKey: currentOp, opLabel: live.capture.op.label,
    baseRevision: live.capture.baseRevision, baseLastWriter: live.baseLastWriter, detectedAt: nowIso(), detectedReason: reason, readEvidence: evidenceOf(live),
    targets, unapplied: [rejected ? 'この送信は書込前に拒否・数量へ未反映' : live.unsavedSend ? '前回の送信は保存されていない・数量へ未反映' : '未送信・数量へ未反映'] };
}

// 外部更新の通知や書込前の拒否で、フォームを消す前に元入力を捕捉する。すでに未解消の入力があれば上書きしない。
function captureLiveInput(origin: ConflictOrigin, reason: string, targets: readonly string[] = []): void {
  const live = liveInput;
  if ((conflict !== null && conflict.kind !== 'resolved') || live === null || !live.form.isConnected) return;
  const rejected = origin.kind === 'rejected';
  const source = liveCaptureSource(live, origin, reason, rejected ? targets : []);
  const made = captureDraft(source, () => crypto.randomUUID());
  if (made.kind === 'unchanged') return;
  if (made.kind === 'kept') {
    // 識別子を作れないときも入力は消さない。表示用の仮の識別子で転記用に示し、退避は成立させない。
    const fallback = captureDraft(source, () => `unsaved-${Date.now()}`);
    if (fallback.kind === 'captured') { conflict = { kind: 'saveFailed', draft: fallback.draft, reason: made.reason }; holdForm(live.form); }
    return;
  }
  const written = writeDraft(draftSource, made.draft, live.generation ?? undefined);
  if (written.kind === 'retained') { conflict = { kind: 'unresolved', draft: made.draft }; conflictRaw = written.raw; resetConflictInput(); void archiveLocalDraft(written.raw); }
  else { conflict = { kind: 'saveFailed', draft: made.draft, reason: written.reason }; holdForm(live.form); }
}

// 外部更新のない内容不一致では、更新競合と推測して元入力を退避しない。
async function captureRejectedInput(result: CommitResult, opId: string, units: readonly UnitState[]): Promise<void> {
  const targets = units.flatMap(unit => unit.targets);
  if (result.kind === 'conflict') { captureLiveInput({ kind: 'rejected', opId, attemptedAt: nowIso(), reason: 'snapshotChanged' }, '送信の保存前検査で外部の更新を検出した', targets); return; }
  if (result.kind !== 'mismatch') return;
  // 書込前の拒否の直後に、保存先の最新の版を読み直して外部の更新の有無を判断する（読むだけで保存先は変えない）。
  const head = await load(browserStore);
  if (head.kind === 'ok' && !sameSnapshot(head.snapshot, snapshot)) captureLiveInput({ kind: 'rejected', opId, attemptedAt: nowIso(), reason: 'identityCollision' }, '送信の保存前検査で外部の更新と操作IDの内容不一致を検出した', targets);
}

function resetConflictInput(): void {
  conflictCopied = false; conflictConfirmed = null; conflictMessage = null; quotaFailure = null; withdrawFixed = null; withdrawnNotice = null;
  conflictDecision = { outcome: null, reason: '', actor: actorSelect.value };
}

function restoreConflict(): void {
  const read = readDraft(draftSource);
  if (read.kind === 'ready') { conflict = { kind: 'unresolved', draft: read.draft }; conflictRaw = read.raw; resetConflictInput(); }
  else if (read.kind === 'unreadable') { conflict = { kind: 'unreadable', raw: read.raw, reason: read.reason }; resetConflictInput(); }
}

// 保存済みの照合記録が元入力と全文一致して読み戻せたときだけ、タブ内の退避を削除して確定済みの表示にする。
function finalizeConflict(): void {
  // 初期化・復元で写しが置き換わり、表示していた確定済みの照合記録が保存先に無くなったら、古い表示を残さない。
  if (conflict?.kind === 'resolved') {
    const shown = JSON.stringify(conflict.review);
    if (!snapshot.conflictReviews.some(review => JSON.stringify(review) === shown)) conflict = null;
  }
  if (conflict?.kind !== 'unresolved' || pending !== null || stale) return;
  if (generationOf(snapshot) !== null && !(sharedSelected?.kind === 'valid' && sharedSelected.entry.kind === 'terminal' && sharedSelected.entry.disposition === 'review')) return;
  const { draft } = conflict;
  const review = snapshot.conflictReviews.find(r => r.reviewId === draft.reviewId);
  if (review === undefined) return;
  if (JSON.stringify(review.draft) !== JSON.stringify(draft)) { conflictMessage = '同じ元入力に、内容の違う照合結果がすでに保存されています。退避した元入力は残しています。'; return; }
  if (conflictRaw !== null) {
    const cleared = clearDraft(draftSource, draft.reviewId, conflictRaw);
    conflictMessage = cleared.kind === 'cleared' ? null : `照合結果は保存済みですが、タブ内の退避を削除できませんでした：${cleared.reason}`;
  }
  conflict = { kind: 'resolved', review }; conflictRaw = null;
}

function conflictHold(): string | null {
  if (stale) return '別の画面で記録が保存されました。再読込してから照合してください';
  if (pending !== null) return '保存中・結果不明の操作を、照会・再試行・取りやめで確かめてから照合してください';
  if (generationOf(snapshot) !== null) {
    if (sharedCaptureBusy || sharedSelected?.kind !== 'valid') return '元入力の共有退避が完了してから照合してください';
    if (sharedSelected.entry.generation !== generationOf(snapshot)) return '元の台帳世代が異なります。原文を控え、現在の記録と別に照合してください';
  }
  const reviewId = conflict?.kind === 'unresolved' ? conflict.draft.reviewId : null;
  if (snapshot.conflictReviews.some(review => review.reviewId === reviewId)) return '同じ元入力の照合結果がすでに保存されています。別の結果では保存しません';
  return conflictBusy ? '照合結果を保存しています' : null;
}
function currentBasis(): ConfirmationBasis | null {
  return conflict?.kind === 'unresolved' ? basisOf(conflict.draft, snapshotKey(), resetEpoch, conflictDecision) : null;
}

// 現在の写しに対して、いまの決定で保存したときの照合記録の使用量。結果が未選択でも、二つの結果の文字列は同じ長さなので使用量は変わらない。
// reasonOnlyは、理由を最短の有効な一文字にすれば上限内に収まる（理由を短くすれば記録できる）こと。理由は空にできないので、空で測らない。
function candidateUsage(): (ReturnType<typeof reviewUsage> & { reasonOnly: boolean }) | null {
  if (conflict?.kind !== 'unresolved') return null;
  const { outcome, reason, actor } = conflictDecision, { draft } = conflict;
  const usage = (text: string) => reviewUsage(snapshot.conflictReviews, { eventId: nextOpIdOf(snapshot), reviewId: draft.reviewId, draft,
    resolution: { outcome: outcome ?? 'reenter', reason: text, actor, at: nowIso() } });
  const full = usage(reason);
  return { ...full, reasonOnly: full.over && !usage('x').over };
}

// 容量で照合結果を記録できないときだけ、記録なしの取下げを提示する。保存を止める理由（再読込待ち・保存中の操作・同じ元入力の結果）があれば提示しない。
function withdrawOffer(): 'budget' | 'quota' | null {
  if (conflict?.kind !== 'unresolved' || conflictRaw === null || conflictHold() !== null) return null;
  const usage = candidateUsage();
  if (usage?.over === true && !usage.reasonOnly) return 'budget';
  const current = currentBasis();
  return quotaFailure !== null && current !== null && confirmationStale(quotaFailure, current) === null ? 'quota' : null;
}
function withdrawStale(): boolean {
  const fixed = withdrawFixed;
  return fixed !== null && (conflict?.kind !== 'unresolved' || fixed.raw !== conflictRaw || fixed.reviewId !== conflict.draft.reviewId || fixed.snapshotKey !== snapshotKey() || fixed.epoch !== resetEpoch || withdrawOffer() !== fixed.offered);
}

// 台帳・供給の記録と、保存結果の解消・照合の記録を更新に数える（UI-07）。
function lastRecordedAt(): string | null {
  return [ledger.history.at(-1)?.recordedAt, supply.log.at(-1)?.recordedAt, ...snapshot.saveChecks.map(c => c.resolution.at), ...snapshot.conflictReviews.map(r => r.resolution.at)]
    .filter((x): x is string => x !== undefined).reduce<string | null>((latest, at) => latest === null || Date.parse(at) > Date.parse(latest) ? at : latest, null);
}

// 保存先に確定している照合記録を、業務操作の履歴とは別に一覧する（復元・再読込のあとも参照できる）。原文はtextContentだけで示す。
let reviewsOpen = false;
// 写しに書けていても、保存中・結果不明の操作の照合記録は照会・再試行・取りやめで確かめるまで確定済みと示さない。
function confirmedReviews(): readonly ConflictReview[] {
  return snapshot.conflictReviews.filter(review => review.eventId !== pending?.opId);
}
function confirmedReviewsNode(): HTMLElement {
  const reviews = confirmedReviews();
  const none = { outcome: null, reason: '', actor: '' };
  const shown = conflict?.kind === 'resolved' ? JSON.stringify(conflict.review) : null;
  const node = h('details', reviewsOpen ? { open: '' } : {}, h('summary', {}, `確定した照合記録（${reviews.length}件${shown === null ? '' : '。うち1件は上に表示中'}・業務操作の履歴とは別に数えます）`), ...reviews.filter(review => JSON.stringify(review) !== shown).map(review => conflictPanelNode(
    panelModel({ state: { kind: 'resolved', review }, latest: null, decision: none, copied: false, confirmed: null, snapshotKey: snapshotKey(), epoch: resetEpoch }),
    { decision: none, copied: false, confirmedChecked: false, actors: [] }, conflictHandlers)));
  node.addEventListener('toggle', () => { reviewsOpen = node.open; });
  return node;
}

function conflictSupplyNotes(state: PanelState): string[] {
  const notes = cancelledRequestLines(state, supply);
  if (state.kind !== 'unresolved' || state.draft.opKey !== 'allocate') return notes;
  const receipt = state.draft.fields.find(field => field.name === 'receipt');
  if (receipt && 'value' in receipt && receipt.value) {
    const balance = allocationBalance(ctx, receipt.value, '');
    if (balance) notes.push(`箱${receipt.value}：${balance}`);
  }
  return notes;
}

function renderConflict(): void {
  const root = section('conflict');
  root.hidden = conflict === null && confirmedReviews().length === 0 && withdrawnNotice === null;
  if (conflict === null) {
    if (withdrawnNotice !== null) root.append(h('p', { role: 'status' }, withdrawnNotice));
    if (confirmedReviews().length > 0) root.append(confirmedReviewsNode());
    return;
  }
  const current = currentBasis();
  const why = current === null ? null : confirmationStale(conflictConfirmed, current);
  if (why !== null) { conflictConfirmed = null; conflictMessage = why; }
  if (withdrawStale()) { withdrawFixed = null; conflictMessage = '確認後に記録・入力・容量の状態が変わったため、取下げの確認をやり直してください。'; }
  const offered = withdrawOffer();
  const actors = Object.values(ledger.masters.actors).filter(a => a.active).map(a => a.id);
  if (!actors.includes(conflictDecision.actor)) conflictDecision = { ...conflictDecision, actor: actors.includes(actorSelect.value) ? actorSelect.value : actors[0] ?? '' };
  const model = panelModel({ state: conflict, latest: stale ? null : { revision: snapshot.revision, lastWriter: snapshot.lastWriter, recordedAt: lastRecordedAt(),
    requestNotes: conflictSupplyNotes(conflict),
    summary: `在庫の保管単位${Object.keys(ledger.lots).length}件・履歴${ledger.history.length}件・照合記録${snapshot.conflictReviews.length}件${snapshot.conflictReviews.length === confirmedReviews().length ? '' : '（うち保存結果を確認中の1件）'}（業務操作の履歴とは別に数えます）` },
    decision: conflictDecision, copied: conflictCopied, confirmed: conflictConfirmed, snapshotKey: snapshotKey(), epoch: resetEpoch, hold: conflictHold(),
    capacity: candidateUsage(), withdraw: offered === null ? null : { offered, ack: withdrawFixed !== null } });
  root.append(conflictPanelNode(model, { decision: conflictDecision, copied: conflictCopied, confirmedChecked: conflictConfirmed !== null, actors, withdrawAck: withdrawFixed !== null }, conflictHandlers));
  if (conflictMessage !== null) root.append(h('p', { class: 'error', role: 'status' }, conflictMessage));
  if (confirmedReviews().length > 0) root.append(confirmedReviewsNode());
}

function invalidateConfirmation(): void { conflictConfirmed = null; }
const conflictHandlers: PanelHandlers = {
  setCopied: value => { conflictCopied = value; invalidateConfirmation(); renderConflict(); },
  setConfirmed: value => {
    const made = currentBasis();
    if (value && made === null) { conflictConfirmed = null; conflictMessage = '解消の結果を選んでから確認してください'; }
    else { conflictConfirmed = value ? made : null; conflictMessage = null; }
    renderConflict();
  },
  setOutcome: value => { conflictDecision = { ...conflictDecision, outcome: value }; invalidateConfirmation(); renderConflict(); },
  setReason: value => { conflictDecision = { ...conflictDecision, reason: value }; invalidateConfirmation(); },
  setActor: value => { conflictDecision = { ...conflictDecision, actor: value }; invalidateConfirmation(); renderConflict(); },
  confirm: () => { void guarded(resolveConflict); },
  discardUnreadable: discardUnreadableConflict,
  setWithdrawAck: value => {
    const offered = withdrawOffer();
    withdrawFixed = value && offered !== null && conflict?.kind === 'unresolved' && conflictRaw !== null
      ? { raw: conflictRaw, reviewId: conflict.draft.reviewId, snapshotKey: snapshotKey(), epoch: resetEpoch, offered } : null;
    renderConflict();
  },
  withdraw: () => { void guarded(withdrawConflict); },
  reload: () => {
    if (sharedCaptureBusy) { conflictMessage = '共有退避の保存完了を待ってから再読込してください'; renderConflict(); }
    else if (conflict?.kind === 'saveFailed') { conflictMessage = '入力を退避できていないため、再読込すると入力が消えます。表示している元入力を転記してください'; renderConflict(); }
    else window.location.reload();
  },
};

function discardUnreadableConflict(): void {
  if (conflict?.kind !== 'unreadable' || conflict.raw === null || !conflictCopied) return;
  const done = discardUnreadableDraft(draftSource, conflict.raw);
  if (done.kind === 'cleared') { conflict = null; conflictRaw = null; conflictMessage = null; }
  else conflictMessage = `読めない退避を取り下げられませんでした（原文は残しています）：${done.reason}`;
  renderAll();
}

// 容量で記録できない有効な退避を、共有の記録へ何も書かずにこのタブから取り下げる。実行直前に保存先を読み直し、提示時と同じ状態であることを要求する。
async function withdrawConflict(): Promise<void> {
  const state = conflict, fixed = withdrawFixed;
  if (state?.kind !== 'unresolved' || fixed === null || !conflictCopied) return;
  if (withdrawStale()) { withdrawFixed = null; conflictMessage = '確認後に記録・入力・容量の状態が変わったため、取り下げませんでした。確認をやり直してください。'; renderConflict(); return; }
  const loaded = await load(browserStore);
  if (loaded.kind !== 'ok' || loaded.pending !== null || loaded.recovered !== null || !sameSnapshot(loaded.snapshot, snapshot)) {
    withdrawFixed = null;
    if (loaded.kind === 'ok' && !sameSnapshot(loaded.snapshot, snapshot)) markStale('記録なし取下げの前の確認で外部の更新を検出した');
    else if (loaded.kind === 'ok') await readback();
    conflictMessage = '保存先が変わった、または保存中の操作があるため、取り下げませんでした。元入力は残しています。再読込して確かめてください。';
    renderAll();
    return;
  }
  const generation = generationOf(snapshot);
  if (generation !== null) {
    try {
      if (sharedSelected === null) throw new Error('共有退避を確認できません');
      await withdrawShared(repository(), snapshot, sharedSelected, conflictCopied, actorSelect.value, nowIso(), generation);
      await refreshShared(); renderAll();
    } catch (error) { conflictMessage = `取り下げていません：${error instanceof Error ? error.message : String(error)}`; renderConflict(); }
    return;
  }
  const done = clearDraft(draftSource, state.draft.reviewId, fixed.raw);
  if (done.kind === 'cleared') {
    conflict = null; conflictRaw = null; resetConflictInput();
    withdrawnNotice = 'このタブの退避を記録せずに取り下げました。照合済みではありません。共有の照合記録・確認者・解消結果は残っていません。';
  } else conflictMessage = `退避を取り下げられませんでした（元入力は残しています）：${done.reason}`;
  renderAll();
}

function reviewSaveMessage(result: CommitResult): string | null {
  switch (result.kind) {
    case 'failed': return result.quota === true ? `保存先の容量が不足して照合結果を保存できませんでした（容量の上限の超過ではありません。未保存です）。元入力は残しています：${result.reason}`
      : `照合結果を保存できませんでした（元入力は残しています）：${result.reason}`;
    case 'mismatch': return `照合結果を保存できませんでした（元入力は残しています）：${result.reason}`;
    case 'unknown': case 'partial': return '照合結果の保存結果が不明です。上の「保存の状態」で照会・再試行・取りやめを選んでください。元入力は残しています。';
    case 'conflict': return '別の画面で記録が保存されました。再読込してから照合してください。元入力は残しています。';
    default: return null;
  }
}

// 最新の記録を確認した利用者の決定を、通常の保存単位（一単位・一記録）として一回だけ保存する。
async function resolveConflict(): Promise<void> {
  const state = conflict;
  if (state?.kind !== 'unresolved' || conflictBusy) return;
  const held = conflictHold();
  if (held !== null) { conflictMessage = held; renderConflict(); return; }
  const { reason, actor } = conflictDecision;
  const basis = currentBasis();
  const staleWhy = basis === null ? null : confirmationStale(conflictConfirmed, basis);
  if (basis === null || conflictConfirmed === null || staleWhy !== null || !conflictCopied || reason.trim() === '' || actor.trim() === '') {
    if (staleWhy !== null) invalidateConfirmation();
    conflictMessage = staleWhy ?? '元入力を控え、最新の記録を確認し、結果・理由・確認者を入れてから保存してください';
    renderConflict();
    return;
  }
  if (candidateUsage()?.over === true) { conflictConfirmed = null; conflictMessage = '照合記録の容量の上限を超えるため、保存しませんでした（何も書き込んでいません）。元入力は残しています。'; renderConflict(); return; }
  const epoch = resetEpoch, key = snapshotKey();
  conflictBusy = true; quotaFailure = null;
  try {
    const review = parseConflictReview({ eventId: nextOpIdOf(snapshot), reviewId: state.draft.reviewId, draft: state.draft,
      resolution: { outcome: basis.outcome, reason, actor, at: nowIso() } });
    const fingerprint = await conflictReviewFingerprint(review);
    // 非同期の計算のあいだに、写し・世代・保存中の操作・未解消の入力・確認が変わっていないか再検査する。
    const after = currentBasis();
    if (resetEpoch !== epoch || snapshotKey() !== key || conflict !== state || stale || pending !== null || !conflictCopied || conflictConfirmed === null || after === null || confirmationStale(basis, after) !== null) {
      throw new Error('計算中に記録または入力が変わったため、確認をやり直してください');
    }
    const unit: UnitState = { ledger, supply, conflictReviews: [...snapshot.conflictReviews, review], targets: [] };
    unit.targets.push(...targetsOf(snapshot, unit));
    const op = { opId: review.eventId, opLabel: reviewOpLabel, fingerprint, values: reviewPendingValues(review), actor, startedAt: review.resolution.at, savingSince: review.resolution.at };
    const result = await commit(browserStore, snapshot, op, [unit]);
    await applyCommit(result, op.opId);
    await refreshShared();
    if (result.kind === 'failed' && result.quota === true && pending === null) quotaFailure = basis;
    conflictMessage = reviewSaveMessage(result);
  } catch (error) {
    conflictMessage = `照合結果を保存できませんでした（元入力は残しています）：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    // 確定しなかった候補は、未保存でも結果不明でも失効させる。次の候補は明示の再確認から最新の操作ID・確認日時で作る。
    conflictBusy = false; conflictConfirmed = null;
    renderAll();
  }
}

function renderAll(): void {
  finalizeConflict();
  renderShared();
  const unreadable = saveView.kind === 'unreadable';
  actorSelect.disabled = unreadable;
  document.getElementById('actor-unavailable')!.hidden = !unreadable;
  if (!unreadable) renderActors();
  renderSave();
  if (unreadable) {
    document.getElementById('updated')!.textContent = '最終記録更新：保存記録を読み込めないため確認できません。';
    document.getElementById('conflict')!.hidden = true;
    const input = document.getElementById('input')!;
    for (const child of input.children) if (child instanceof HTMLElement && child.id !== 'input-h') child.hidden = true;
    const explanation = document.getElementById('input-unavailable') ?? h('p', { id: 'input-unavailable' }, '保存記録を読み込めないため、新しい記録を入力できません。上部の保存の状態から回復操作を選んでください。');
    explanation.hidden = false;
    input.append(explanation);
    return;
  }
  renderConflict();
  renderViews();
  renderInput();
  renderGettingStarted();
}

// 案内は入力欄の操作を切り替えるだけで、記録を作らない。
function renderGettingStarted(): void {
  const { actors, locations, items } = ledger.masters;
  const steps = [
    { op: 'masterActor', label: '担当者（自分の名前）を登録する', done: Object.keys(actors).length > 0 },
    { op: 'masterLocation', label: '置き場所を登録する', done: Object.keys(locations).length > 0 },
    { op: 'masterItem', label: '品目と単位を登録する', done: Object.keys(items).length > 0 },
  ];
  const root = section('getting-started');
  root.hidden = steps.every(step => step.done);
  if (root.hidden) return;
  const next = steps.find(step => !step.done)!;
  const open = h('button', { type: 'button' }, '入力欄で開く');
  open.addEventListener('click', () => {
    switchOperation(next.op);
  });
  root.append(
    h('p', {}, '記録を始める前に、次の順で登録してください。その後、現物の登録で在庫を記録します。'),
    h('ol', {}, ...steps.map(step => h('li', {}, `${step.label}：${step.done ? '登録済み' : '未登録'}`, ...(step === next ? [' ', open] : [])))),
  );
}

function renderCase(): void {
  const root = section('case');
  const cases = Object.values(ledger.masters.cases);
  if (!cases.some((c) => c.id === selectedProject)) selectedProject = cases.find((c) => c.active)?.id ?? cases[0]?.id ?? '';
  const choice = selectField('case-project', '表示する案件・用途', cases.map((c) => [c.id, caseRef(ledger.masters, c.id)]), selectedProject);
  choice.addEventListener('change', event => {
    if (event.target instanceof HTMLSelectElement) selectedProject = event.target.value;
    renderCase();
  });
  root.append(choice, caseDetailPanel(ledger, supply, selectedProject, id => { selectedLot = id; renderViews(); navigation.select({ kind: 'detail' }); }, { ops: allOps, open: switchOperation, forecastHint: supplyForecast.hint }));
  wrapTables(root);
}

// 履歴は長くなるので、選んだ記録と操作は一覧の上に置き、IDを押した直後に見える位置にする。
function renderHistory(): void {
  const root = section('history');
  const event = ledger.history.find((e) => e.eventId === selectedEvent);
  if (event !== undefined) {
    const actions = Object.entries(visibleOps()).filter(([, op]) => op.subject?.kind === 'event' && op.subject.accepts(event));
    const button = ([key, op]: [string, UiOp]) => {
      const node = h('button', { type: 'button', 'data-op': key }, op.label);
      node.addEventListener('click', () => switchOperation(key, { kind: 'event', id: event.eventId }));
      return node;
    };
    root.append(
      h('h3', { id: 'event-selected-h', tabindex: '-1' }, '選んだ記録'),
      h('p', {}, historyChoices([event], true)[0]![1]),
      actions.length === 0 ? h('p', {}, 'この記録にできる操作はない') : h('div', { role: 'group', 'aria-label': 'この記録にできる操作' }, ...actions.map(button)),
    );
  }
  root.append(historyList(ledger.history, undefined, (id) => {
    selectedEvent = id;
    renderHistory();
    document.getElementById('event-selected-h')!.focus();
  }));
}

// 日付をまたいでも入力中の操作を作り直さず、納期の表示だけを更新する。
function refreshSupplyDate(): void {
  const input = document.querySelector<HTMLInputElement>('#supply [name=asOf]');
  if (input && input.defaultValue !== supplyAsOf()) {
    renderRequests();
    renderFollowup();
  }
}

function scheduleSupplyDate(): void {
  const tomorrow = Date.parse(`${tokyoText(new Date()).slice(0, 10)}T00:00:00+09:00`) + 86_400_000;
  window.setTimeout(() => {
    refreshSupplyDate();
    scheduleSupplyDate();
  }, tomorrow - Date.now());
}

function renderRequests(): void {
  renderSupply(ctx, {
    forecastHint: supplyForecast.hint,
    ops: allOps,
    selected: selectedRequest,
    select: (id, focus) => {
      selectedRequest = id;
      renderRequests();
      document.getElementById(focus)!.focus();
    },
    open: (op, id) => switchOperation(op, { kind: 'request', id }),
    start: (op) => switchOperation(op, null),
  });
}

function renderMasters(): void {
  const root = section('masters');
  root.append(...mastersPanel(ledger, visibleOps(), selectedMaster, {
    select: (key, focus) => {
      selectedMaster = key;
      masterKind = masterKindOf(key);
      renderMasters();
      document.getElementById(focus)!.focus();
    },
    open: (op, target) => switchOperation(op, target === undefined ? null : { kind: 'master', id: target }),
    // 簡単操作モードではセットの行き先を出さないので、そこへ移る入口も出さない。
    ...(mode === 'simple' ? {} : { openSets: (item: string) => {
      selectedSet = { product: item, template: '' };
      renderSets();
      navigation.select({ kind: 'destination', destination: 'sets' });
      document.getElementById('sets-h')!.focus();
    } }),
    query: masterQuery,
    setQuery: query => { masterQuery = query; },
    kind: masterKind,
    setKind: kind => { masterKind = kind; },
  }));
  wrapTables(root);
}

function renderSets(): void {
  if (!own(supply.receiptTemplates, selectedSet.template)) selectedSet = { ...selectedSet, template: '' };
  section('sets').append(...setsPanel(ledger, supply, selectedSet, value => { selectedSet = value; renderSets(); }, (key, id) => {
    switchOperation(key, id === undefined ? null : { kind: 'template', id });
  }, key => allOps[key]!.label));
}

function renderFollowup(): void {
  const root = section('followup');
  root.append(followupPanel(ledger, supply, supplyAsOf(), supplyForecast.hint));
  wrapTables(root);
}

function stopUnreadable(reason: string): void {
  saveView = { kind: 'unreadable', reason };
  renderAll();
}

async function readback(): Promise<void> {
  const loaded = await load(browserStore);
  if (loaded.kind === 'unreadable') { stopUnreadable(loaded.reason); return; }
  if (loaded.kind !== 'ok') { stopUnreadable('保存済みの写しが見つからない。再読込してください'); return; }
  useSnapshot(loaded.snapshot);
  if (loaded.recovered !== null) { pending = null; saveView = { kind: 'recovered', check: loaded.recovered }; }
  else pending = loaded.pending ?? pending;
}

function savedReview(view: SaveView): string | undefined {
  return view.kind === 'saved' ? view.review : undefined;
}

function savedView(previous: Ledger, next: Ledger, opId: string): SaveView {
  // 差異のメモなど、確認事項が開いても数量の反映を保留したわけではない操作がある。
  const opened = openIssues(next).filter(issue => !own(previous.issues, issue.id));
  if (!opened.length) return { kind: 'saved', opId };
  const reasons = new Set(opened.map(({ reason }) => {
    const label = issueLabel[reason];
    return reason === 'lateEntry' || reason === 'unassigned' ? `${label}のため未反映` : label;
  }));
  return { kind: 'saved', opId, review: `確認事項が${opened.length}件開いた。${[...reasons].join('、')}。「確認・履歴」で確認してください` };
}

async function applyCommit(result: CommitResult, opId: string): Promise<void> {
  saveError = null;
  switch (result.kind) {
    case 'unreadable':
      stopUnreadable(result.reason); break;
    case 'saved':
      saveView = savedView(ledger, result.snapshot.ledger, opId);
      useSnapshot(result.snapshot); pending = null; break;
    case 'duplicate':
      useSnapshot(result.snapshot); pending = null; saveView = { kind: 'duplicate', opId, ...(result.remainder === undefined ? {} : { remainder: result.remainder }) }; break;
    case 'partial':
      useSnapshot(result.snapshot); pending = result.pending; saveView = pendingView(result.pending, { snapshot: result.snapshot, savedUnits: result.saved, total: result.total }, result.reason);
      if (saveView.kind === 'unknown') saveError = `処理を完了できなかった：${result.reason}`;
      break;
    case 'unknown':
      pending = result.pending; saveView = { ...result, inquiry: null }; await readback(); break;
    case 'recovered':
      useSnapshot(result.snapshot); pending = null; saveView = { kind: 'recovered', check: result.check }; break;
    case 'failed':
      if (pending === null) saveView = result;
      else saveError = `処理を完了できなかった：${result.reason}`;
      break;
    case 'mismatch': {
      const head = await load(browserStore);
      if (head.kind === 'ok' && !sameSnapshot(head.snapshot, snapshot)) {
        markStale('保存の応答で外部の更新と操作IDの内容不一致を検出した');
        invalidateConfirmation();
        saveView = { kind: 'conflict' };
      }
      if (pending === null && !stale) {
        saveView = { kind: 'rejected', reason: `記録していない：${result.reason}` };
      } else saveError = result.reason;
      break;
    }
    case 'conflict': markStale('保存の応答で外部の更新を検出した'); saveView = result; break;
    default: { const exhaustive: never = result; return exhaustive; }
  }
}

async function applySettlement(result: SettleResult, original: Pending): Promise<void> {
  if (result.kind === 'settled') {
    useSnapshot(result.snapshot); pending = null; saveError = null;
    saveView = { ...result, pending: original };
  } else await applyCommit(result, original.opId);
}

async function pendingAction(action: 'inquire' | 'retry' | 'abandon' | 'confirmSaved'): Promise<void> {
  const original = pending;
  if (original === null || stale) return;
  try {
    if (action === 'inquire') {
      const inquiry = await inquire(browserStore, original);
      useSnapshot(inquiry.snapshot);
      if (saveView.kind === 'unknown' || saveView.kind === 'partial') saveView = { ...saveView, inquiry };
      saveError = null;
    } else {
      // 最初の担当者の登録を確かめる時点では選べる担当者がいないため、登録しようとした本人を記録する。
      const actor = Object.keys(ledger.masters.actors).length === 0 ? original.actor : actorSelect.value;
      const at = nowIso();
      if (action === 'retry') await applyCommit(await retry(browserStore, snapshot, original, actor, at), original.opId);
      else await applySettlement(action === 'abandon' ? await abandon(browserStore, snapshot, original, actor, at) : await confirmSaved(browserStore, snapshot, original, actor, at), original);
    }
  } catch (error) {
    saveError = `処理を完了できなかった：${error instanceof Error ? error.message : String(error)}`;
    await readback();
  }
  try { await refreshShared(); } catch (error) { sharedCaptureError = String(error); }
  renderAll();
}

const saveActions: SaveActions = {
  inquire: () => { void guarded(() => pendingAction('inquire')); }, retry: () => { void guarded(() => pendingAction('retry')); }, abandon: () => { void guarded(() => pendingAction('abandon')); }, confirmSaved: () => { void guarded(() => pendingAction('confirmSaved')); },
  reload: () => conflictHandlers.reload(),
  unreadableReset: () => askReset('空の台帳', () => ({ ledger: emptyLedger, supply: emptySupply }), true),
  unreadableRestore: () => chooseRestoreFile(true),
};

function renderSave(): void {
  supplyForecast.setBlocked(stale || pending !== null || (conflict !== null && conflict.kind !== 'resolved')
    || ['unknown', 'partial', 'conflict', 'reviewConflict', 'replaceUncertain', 'unreadable'].includes(saveView.kind));
  syncNavigation();
  const active = document.activeElement;
  const focusOrigin = active !== null && document.getElementById('management-feedback')!.contains(active) ? 'management'
    : active !== null && document.getElementById('save')!.contains(active) ? 'recovery' : null;
  const root = section('save');
  root.classList.toggle('save-compact', saveView.kind === 'ready' && saveError === null && notice === null && resetRequest === null && (conflict === null || conflict.kind === 'resolved') && conflictMessage === null && withdrawnNotice === null);
  const management = section('management-feedback');
  const target = (origin: FeedbackOrigin) => origin === 'management' ? management : root;
  const status = saveView.kind === 'ready' && conflict !== null && conflict.kind !== 'resolved'
    ? { kind: 'reviewConflict' as const } : saveView;
  root.append(savePanel(status, saveActions, saveError));
  if (notice !== null) target(noticeOrigin).append(h('p', { 'aria-live': 'polite', class: 'notice' }, notice));
  if (resetRequest !== null) {
    const epoch = resetEpoch;
    const request = resetRequest;
    target(resetOrigin).append(resetPanel(request, () => {
      if (resetRequest !== request) return;
      restoreSelection++;
      resetRequest = null; resetFailure = null;
      if (resetEpoch === epoch) renderSave();
      else renderAll();
    }, resetFailure));
  }
  if (focusOrigin !== null && active !== null && !active.isConnected) {
    const id = focusOrigin === 'recovery' ? 'save-h' : navigation.current === 'management' ? 'management-feedback-h' : `nav-${navigation.current}`;
    document.getElementById(id)!.focus();
  }
}

function askReset(label: string, next: () => RecordContents, unreadable = false): void {
  askReplace((run, current) => requestReset(label, run, current), next, unreadable, '初期化した');
}

const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function download(name: string, content: string | Uint8Array<ArrayBuffer>, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = h('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const blockedFor = (action: string): string => `保存結果不明・一部だけ保存した入力を、照会・再試行・取りやめで確かめてから${action}してください。`;

async function saveBackup(): Promise<void> {
  notice = null;
  noticeOrigin = 'management';
  if (stale) { saveView = { kind: 'conflict' }; notice = savePresentation(saveView).lines.join(' '); renderSave(); return; }
  if (pending !== null) { notice = `バックアップを作らなかった。${blockedFor('バックアップ')}`; renderSave(); return; }
  const loaded = await load(browserStore);
  if (loaded.kind === 'unreadable') { notice = `バックアップを作れない：保存された記録を読み込めない（理由：${loaded.reason}）`; stopUnreadable(loaded.reason); return; }
  if (loaded.kind !== 'ok' || loaded.recovered !== null || !sameSnapshot(loaded.snapshot, snapshot)) { markStale('バックアップを作る前の確認で外部の更新を検出した'); saveView = { kind: 'conflict' }; notice = savePresentation(saveView).lines.join(' '); renderAll(); return; }
  if (loaded.pending !== null) { notice = `バックアップを作らなかった。${blockedFor('バックアップ')}`; renderSave(); return; }
  try {
    const at = nowIso();
    const name = backupFileName(at);
    const text = await sharedBackupText(repository(), loaded.snapshot, at);
    if (stale || pending !== null || !sameSnapshot(loaded.snapshot, snapshot)) {
      notice = '作成中に台帳の状態が変わったため、バックアップを作らなかった。現在の記録を確認してからやり直してください';
    } else {
      download(name, text, 'application/json');
      exportNotice = backupResultText(name, recordCountsOf(loaded.snapshot));
      notice = exportNotice;
    }
  } catch (error) {
    notice = `バックアップを作れなかった：${error instanceof Error ? error.message : String(error)}`;
  }
  renderSave();
}

const restoreInput = document.getElementById('backup-file') as HTMLInputElement;

// 部品の読み込みは、配信が混み合うと通信の失敗で落ちることがある。ブラウザーは失敗した読み込みを同じURLでは覚えたままにするので、
// やり直すときは問い合わせ文字列を変えて別のURLとして読む。
let moduleRead = 0;
function importWithRetry(name: 'xlsx'): Promise<typeof import('./xlsx.ts')>;
function importWithRetry(name: 'viewsheets'): Promise<typeof import('./viewsheets.ts')>;
async function importWithRetry(name: 'xlsx' | 'viewsheets'): Promise<typeof import('./xlsx.ts') | typeof import('./viewsheets.ts')> {
  const read = ++moduleRead;
  for (let attempt = 0; ; attempt++) {
    try { return await import(new URL(`./${name}.js${attempt === 0 ? '' : `?retry=${read}-${attempt}`}`, import.meta.url).href); }
    catch (error) {
      if (attempt >= 4) throw error;
      await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
}

// 閲覧用の出力。保存先も画面の状態も変えない。xlsxを書くSheetJSは、使うときだけ読み込む。
async function exportView(): Promise<void> {
  notice = null;
  try {
    const [{ xlsxOf }, { viewSheetsOf }] = await Promise.all([importWithRetry('xlsx'), importWithRetry('viewsheets')]);
    const at = nowIso();
    const name = viewFileName(at);
    download(name, xlsxOf(viewSheetsOf({ ledger, supply }, at)), xlsxType);
    exportNotice = `閲覧用の出力を書き出した（${name}）。復元には使えない`;
    notice = exportNotice;
  } catch (error) {
    notice = `閲覧用の出力を作れなかった：${error instanceof Error ? error.message : String(error)}`;
  }
  noticeOrigin = 'management';
  renderSave();
}

const actorSelect = document.getElementById('actor') as HTMLSelectElement;
actorSelect.addEventListener('change', () => {
  for (const box of document.querySelectorAll<HTMLInputElement>('#input [data-receipt-confirm]')) box.checked = false;
});

// 担当者の選択肢は利用中の担当者だけ（USR-03）。選んでいた担当者が利用中なら、描き直しても選んだままにする。
function renderActors(): void {
  const current = actorSelect.value;
  const active = Object.values(ledger.masters.actors).filter((a) => a.active).map((a) => a.id);
  actorSelect.replaceChildren(...(active.length === 0 ? [h('option', { value: '' }, '未登録')] : active.map((a) => h('option', { value: a }, a))));
  if (active.includes(current)) actorSelect.value = current;
}
const { askReplace, chooseRestoreFile, cancelRestoreFile, restoreFileChosen } = restoreSelectionOf({
  get snapshot() { return snapshot; },
  get pending() { return pending; }, set pending(value) { pending = value; },
  get stale() { return stale; }, set stale(value) { if (value && !stale) markStale('復元の確認で外部の更新を検出した'); else stale = value; },
  get resetEpoch() { return resetEpoch; }, set resetEpoch(value) { resetEpoch = value; },
  get saveView() { return saveView; }, set saveView(value) { saveView = value; },
  get saveError() { return saveError; }, set saveError(value) { saveError = value; },
  get resetRequest() { return resetRequest; }, set resetRequest(value) { resetRequest = value; },
  get resetOrigin() { return resetOrigin; }, set resetOrigin(value) { resetOrigin = value; },
  get notice() { return notice; }, set notice(value) { notice = value; },
  get noticeOrigin() { return noticeOrigin; }, set noticeOrigin(value) { noticeOrigin = value; },
  get restoreFromUnreadable() { return restoreFromUnreadable; }, set restoreFromUnreadable(value) { restoreFromUnreadable = value; },
  get restoreSelection() { return restoreSelection; }, set restoreSelection(value) { restoreSelection = value; },
  get resetFailure() { return resetFailure; }, set resetFailure(value) { resetFailure = value; },
  get selectedLot() { return selectedLot; }, set selectedLot(value) { selectedLot = value; },
  get message() { return message; }, set message(value) { message = value; },
  get conflictBlock() {
    if (conflict === null || conflict.kind === 'resolved') return null;
    const next = conflict.kind === 'saveFailed' ? '画面に残している元入力を転記し、退避できない原因を直してから' : conflict.kind === 'unreadable' ? '更新競合の欄で、読めない退避の原文を控えて取り下げてから' : '更新競合の欄で照合を終えてから';
    return `未解消の更新競合の入力があるため、初期化・復元はしません。${next}行ってください。`;
  },
}, restoreInput, browserStore, { renderSave, renderAll, useSnapshot, stopUnreadable, blockedFor,
  clearCodeHolds: () => { codeHolds.project = null; codeHolds.location = null; },
}, { load, replace, confirmedUnreadableReset, inquireReplacement, guard: action => guarded(async () => {
  const previous = snapshot;
  await action();
  if (previous === snapshot || saveView.kind !== 'ready') return;
  sharedRows = []; sharedSelected = null; sharedCaptureError = null;
  try { await refreshShared(); } catch (error) { sharedCaptureError = String(error); }
}) });

// サンプルデータは開発と試験のためのもので、配布物の画面には出さない。値は scripts/bundle.mjs が埋め込む。
declare const RELEASE_BUILD: boolean;
if (RELEASE_BUILD) for (const id of ['reset-seed', 'reset-scn02']) document.getElementById(id)!.remove();
else {
  document.getElementById('reset-seed')!.addEventListener('click', () => askReset('固定の架空データ', () => ({ ledger: seedLedger(), supply: emptySupply })));
  document.getElementById('reset-scn02')!.addEventListener('click', () => askReset('SCN-02の架空データ', seedScn02));
}
document.getElementById('reset-empty')!.addEventListener('click', () => askReset('空の台帳', () => ({ ledger: emptyLedger, supply: emptySupply })));
const modeSelect = document.getElementById('mode-select') as HTMLSelectElement;
modeSelect.value = mode;
const modeNote = h('p', { role: 'status' });
modeSelect.after(modeNote);
modeSelect.addEventListener('change', () => {
  const changed = setMode(modeSelect.value === 'advanced' ? 'advanced' : 'simple');
  if (!changed) modeSelect.value = mode;
  modeNote.textContent = changed ? '' : '入力欄に書きかけの入力があります。記録するか取りやめてから切り替えてください。';
});
document.getElementById('reset-practice')!.addEventListener('click', () => askReset('練習用の台帳（架空の登録情報入り）', () => ({ ledger: practiceLedger, supply: emptySupply })));
document.getElementById('backup-save')!.addEventListener('click', () => { void guarded(saveBackup); });
document.getElementById('shared-enable')!.addEventListener('click', () => {
  if (hasEditedLiveInput()) { notice = '入力中の内容を先に記録するか、原文を控えてください。保存方式は変更していません'; noticeOrigin = 'management'; renderSave(); return; }
  if (!window.confirm('他のタブを閉じ、バックアップを控えてから有効にしてください。保存方式を切り替え、旧版へ自動では戻しません。有効にしますか。')) return;
  void guarded(async () => {
    try { await repository().enable(snapshot); window.location.reload(); }
    catch (error) { notice = error instanceof Error ? error.message : String(error); noticeOrigin = 'management'; renderSave(); }
  });
});
document.getElementById('shared-raw')!.addEventListener('click', () => {
  void guarded(async () => {
    try { download(`fuzzy-stock_原資料控え_${Date.now()}.json`, JSON.stringify(await repository().inspectRaw()), 'application/json'); }
    catch (error) { notice = `原資料を控えられない：${error instanceof Error ? error.message : String(error)}`; noticeOrigin = 'management'; renderSave(); }
  });
});
document.getElementById('backup-restore')!.addEventListener('click', () => chooseRestoreFile(false));
document.getElementById('view-export')!.addEventListener('click', () => { void exportView(); });
restoreInput.addEventListener('cancel', cancelRestoreFile);
restoreInput.addEventListener('change', () => { void restoreFileChosen(); });
window.addEventListener('storage', event => {
  if (event.key !== null && event.key !== 'fuzzy-stock/head' && event.key !== 'fuzzy-stock/pending') return;
  // フォームを消す再描画の前に、変更のある入力を元入力として捕捉する。
  markStale('別の画面で記録が保存された');
  saveView = { kind: 'conflict' }; resetRequest = null; renderAll();
});
if (typeof BroadcastChannel !== 'undefined') {
  try {
    const changes = new BroadcastChannel('fuzzy-stock-shared/changes');
    changes.addEventListener('message', event => {
      const data: unknown = event.data;
      if (typeof data === 'object' && data !== null && 'client' in data && data.client !== authorityClient) void checkSharedChanges();
    });
  } catch { /* 通知を使えなくても保存と起動を止めない。操作前・再表示時に照会する。 */ }
}
window.addEventListener('focus', () => { void checkSharedChanges(); });
window.addEventListener('focus', refreshSupplyDate);
document.addEventListener('visibilitychange', refreshSupplyDate);
scheduleSupplyDate();
setupTestHooks(window);
// 退避できていない入力があるあいだは、ブラウザーの再読込・閉じる操作の前に確認を求める。
window.addEventListener('beforeunload', event => { if (conflict?.kind === 'saveFailed' || sharedCaptureBusy || sharedCaptureError !== null) event.preventDefault(); });
{
  const loaded = await load(browserStore);
  if (loaded.kind === 'unreadable') saveView = loaded;
  else if (loaded.kind === 'ok') {
    useSnapshot(loaded.snapshot); pending = loaded.pending;
    if (loaded.recovered !== null) saveView = { kind: 'recovered', check: loaded.recovered };
    else if (pending !== null) {
      if (pending.progress === 'partial') {
        try {
          const inquiry = await inquire(browserStore, pending);
          saveView = pendingView(pending, inquiry);
        } catch (error) { saveView = { kind: 'unreadable', reason: error instanceof Error ? error.message : String(error) }; }
      } else saveView = { kind: 'unknown', pending, inquiry: null };
    }
  } else {
    try { useSnapshot(await replace(browserStore, null, { ledger: emptyLedger, supply: emptySupply })); }
    catch (error) { saveView = { kind: 'unreadable', reason: error instanceof Error ? error.message : String(error) }; }
  }
}
restoreConflict();
if (generationOf(snapshot) !== null) {
  if (conflictRaw !== null) await archiveLocalDraft(conflictRaw);
  else { try { await refreshShared(); } catch (error) { sharedCaptureError = String(error); } }
}
renderAll();
