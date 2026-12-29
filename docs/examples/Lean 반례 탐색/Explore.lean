import Std

/- 명령행으로 규칙의 수치를 받는다. 외부 프로그램이나 결과 파일을 읽지 않는다.
   first는 크기 1부터 검사한다. 크기는 사례에 따라 설비 대수 또는 행동 횟수다. -/
namespace Search

variable {α : Type} (atSize : Nat → List α) (bad : α → Bool)

def first : Nat → Option α
  | 0 => none
  | k + 1 =>
    match first k with
    | some x => some x
    | none => (atSize (k + 1)).find? bad

def Clear (k : Nat) : Prop :=
  ∀ n, 1 ≤ n → n ≤ k → ∀ x ∈ atSize n, bad x ≠ true

def Correct (k : Nat) : Option α → Prop
  | none => Clear atSize bad k
  | some x => ∃ n, 1 ≤ n ∧ n ≤ k ∧ x ∈ atSize n ∧ bad x = true ∧ Clear atSize bad (n - 1)

-- 결과가 있으면 실제 위반이며 그보다 작은 크기에 위반이 없다.
-- 결과가 없으면 검사한 범위의 모든 후보가 통과했다.
theorem correct (k : Nat) : Correct atSize bad k (first atSize bad k) := by
  induction k with
  | zero =>
    intro n lo hi
    omega
  | succ k ih =>
    rw [first]
    cases prev : first atSize bad k with
    | some x =>
      rw [prev] at ih
      obtain ⟨n, lo, hi, mem, hit, prior⟩ := ih
      exact ⟨n, lo, by omega, mem, hit, prior⟩
    | none =>
      rw [prev] at ih
      change Clear atSize bad k at ih
      change Correct atSize bad (k + 1) ((atSize (k + 1)).find? bad)
      cases h : (atSize (k + 1)).find? bad with
      | some x =>
        exact ⟨k + 1, by omega, Nat.le_refl _, List.mem_of_find?_eq_some h,
          List.find?_some h, ih⟩
      | none =>
        intro n lo hi
        by_cases last : n = k + 1
        · subst n
          exact List.find?_eq_none.mp h
        · exact ih n lo (by omega)

end Search

namespace Power

structure Rules where
  turbine : Nat
  oil : Nat
  bonus : Nat
  limit : Nat

-- 서로 다른 두 터빈을 한 쌍으로 센다. 한 쌍당 한 번만 보너스를 준다.
def pairs (n : Nat) := n * (n - 1) / 2
def steamTotal (r : Rules) (n : Nat) := n * r.turbine + pairs n * r.bonus
def oilTotal (r : Rules) (n : Nat) := n * r.oil
def over (r : Rules) (n : Nat) := decide (steamTotal r n > oilTotal r n)
def find (r : Rules) := Search.first (fun n => [n]) (over r) r.limit

theorem checked (r : Rules) :
    match find r with
    | none => ∀ n, 1 ≤ n → n ≤ r.limit → steamTotal r n ≤ oilTotal r n
    | some n => 1 ≤ n ∧ n ≤ r.limit ∧ steamTotal r n > oilTotal r n ∧
        ∀ j, 1 ≤ j → j < n → steamTotal r j ≤ oilTotal r j := by
  have h := Search.correct (fun n => [n]) (over r) r.limit
  change Search.Correct _ _ _ (find r) at h
  cases eq : find r with
  | none =>
    rw [eq] at h
    intro n lo hi
    simpa [over] using h n lo hi n (by simp)
  | some n =>
    rw [eq] at h
    obtain ⟨m, lo, hi, mem, bad, prior⟩ := h
    have same : n = m := by simpa using mem
    subst m
    refine ⟨lo, hi, of_decide_eq_true bad, ?_⟩
    intro j pos lt
    simpa [over] using prior j pos (by omega) j (by simp)

end Power

namespace Forge

inductive Action where
  | make | recycle
open Action

structure Rules where
  start : Nat
  oreIn : Nat
  barsOut : Nat
  barsIn : Nat
  oreOut : Nat
  limit : Nat

structure Stock where
  ore : Nat
  bars : Nat

def step (r : Rules) (s : Stock) : Action → Option Stock
  | make =>
    if s.ore ≥ r.oreIn then some ⟨s.ore - r.oreIn, s.bars + r.barsOut⟩ else none
  | recycle =>
    if s.bars ≥ r.barsIn then some ⟨s.ore + r.oreOut, s.bars - r.barsIn⟩ else none

def finish (r : Rules) (xs : List Action) : Option Stock :=
  xs.foldl (fun s a => s.bind (fun t => step r t a)) (some ⟨r.start, 0⟩)

def gain (r : Rules) (xs : List Action) : Bool :=
  match finish r xs with
  | none => false
  | some s => decide (s.bars = 0 ∧ s.ore > r.start)

def paths : Nat → List (List Action)
  | 0 => [[]]
  | k + 1 =>
    let rest := paths k
    rest.map (make :: ·) ++ rest.map (recycle :: ·)

-- 2가지 행동으로 만들 수 있는 모든 순서를 빠짐없이 생성한다.
theorem paths_cover (xs : List Action) (n : Nat) : xs ∈ paths n ↔ xs.length = n := by
  induction n generalizing xs with
  | zero => simp [paths]
  | succ n ih =>
    cases xs with
    | nil => simp [paths]
    | cons a tail => cases a <;> simp [paths, ih]

def find (r : Rules) := Search.first paths (gain r) r.limit

theorem checked (r : Rules) :
    match find r with
    | none => ∀ xs, 1 ≤ xs.length → xs.length ≤ r.limit → gain r xs ≠ true
    | some xs => 1 ≤ xs.length ∧ xs.length ≤ r.limit ∧ gain r xs = true ∧
        ∀ ys, 1 ≤ ys.length → ys.length < xs.length → gain r ys ≠ true := by
  have h := Search.correct paths (gain r) r.limit
  change Search.Correct _ _ _ (find r) at h
  cases eq : find r with
  | none =>
    rw [eq] at h
    intro xs lo hi
    exact h xs.length lo hi xs ((paths_cover _ _).mpr rfl)
  | some xs =>
    rw [eq] at h
    obtain ⟨n, lo, hi, mem, bad, prior⟩ := h
    have len := (paths_cover xs n).mp mem
    subst n
    refine ⟨lo, hi, bad, ?_⟩
    intro ys pos lt
    exact prior ys.length pos (by omega) ys ((paths_cover _ _).mpr rfl)

end Forge

-- 아래부터는 출력만 담당한다. 모든 수치와 행동 순서는 위의 탐색 결과에서 읽는다.
structure Report where
  failed : Bool
  summary : String
  trace : String

def Power.report (r : Power.Rules) : Report :=
  let row := fun n =>
    let a := Power.steamTotal r n
    let b := Power.oilTotal r n
    let sign := if a > b then ">" else if a = b then "=" else "<"
    s!"{n}대 ({Power.pairs n}쌍)   {a} {sign} {b} kW"
  let rows := fun k => String.intercalate "\n" ((List.range' 1 k).map row)
  match Power.find r with
  | none => ⟨false, s!"1~{r.limit}대에서 출력 상한 충족", rows r.limit⟩
  | some n =>
    let diff := Power.steamTotal r n - Power.oilTotal r n
    ⟨true, s!"최초 {n}대에서 증기터빈이 {diff} kW 초과", rows n⟩

def Forge.trace (r : Forge.Rules) (s : Forge.Stock) : List Forge.Action → String
  | [] => ""
  | a :: rest =>
    let name := match a with | .make => "제작" | .recycle => "분해"
    match Forge.step r s a with
    | none => "실행 불가"
    | some t => s!"\n{name}   광석 {t.ore}개 · 주괴 {t.bars}개" ++ Forge.trace r t rest

def Forge.report (r : Forge.Rules) : Report :=
  let beginAt := s!"시작   광석 {r.start}개 · 주괴 0개"
  match found : Forge.find r with
  | none =>
    ⟨false, s!"1~{r.limit}회에서 광석 증가 경로 없음",
      beginAt ++ s!"\n검사한 행동열 {2 ^ (r.limit + 1) - 2}개 (재료 부족 경로 포함)"⟩
  | some xs =>
    match final : Forge.finish r xs with
    | none => by
      have proof := Forge.checked r
      rw [found] at proof
      have valid : Forge.gain r xs = true := proof.2.2.1
      simp [Forge.gain, final] at valid
    | some last =>
      ⟨true, s!"최소 {xs.length}회로 광석 {last.ore - r.start}개 증가",
        beginAt ++ Forge.trace r ⟨r.start, 0⟩ xs⟩

def parse (args : List String) : Option Report := do
  let mode :: numbers := args | none
  let values ← numbers.mapM String.toNat?
  -- 데모의 대수와 행동 수에만 실행 비용 한도를 둔다.
  match mode, values with
  | "power", [steam, oil, bonus, limit] =>
    guard (1 ≤ limit ∧ limit ≤ 256)
    return Power.report ⟨steam, oil, bonus, limit⟩
  | "forge", [stock, oreIn, barsOut, barsIn, oreOut, limit] =>
    guard (0 < oreIn ∧ 0 < barsIn ∧ 1 ≤ limit ∧ limit ≤ 15)
    return Forge.report ⟨stock, oreIn, barsOut, barsIn, oreOut, limit⟩
  | _, _ => none

def main (args : List String) : IO UInt32 := do
  let some result := parse args | do
    IO.eprintln "power 증기출력 석유출력 쌍보너스 최대대수(1~256)"
    IO.eprintln "forge 시작광석 제작소비 제작생산 분해소비 분해생산 최대횟수(1~15)"
    return 2
  let tag := if result.failed then "위반" else "통과"
  IO.println s!"[{tag}] {result.summary}"
  IO.println result.trace
  return if result.failed then 1 else 0
