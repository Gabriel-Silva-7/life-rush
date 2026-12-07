import balance from "../content/balance.json";
import { clampBank, clampCash, clampDebt } from "./core";
import type { BankOp, BankRejection, PlayerState } from "./types";

// Banco (TS puro): depositar, sacar, pegar e pagar empréstimo, juros da dívida e a cobrança da virada (banco, depois
// mão, e o que faltar vira dívida). Todos os números vêm de `content/balance.json › bank` e `limits`. O tempo é cobrado
// por visita: a primeira operação custa `visitHours` e marca `bankVisitPaid`; as seguintes, na mesma visita, são grátis.

const config = balance.bank;

/** Lugar do prédio do banco no mapa. */
export const bankPlaceId = config.placeId;
/** Teto da dívida total (com juros). */
export const debtCap = config.debtCap;
export const bankOps: readonly BankOp[] = ["deposit", "withdraw", "borrow", "repay"];
/** Juros por semana, em centésimos de % (300 = 3%). */
export const weeklyInterestBps = config.weeklyInterestBps;

/** O que a regra do banco precisa saber de quem age. */
export type BankActor = Pick<PlayerState, "placeId" | "hours" | "cash" | "bank" | "debt" | "bankVisitPaid">;

/** Horas da primeira operação de uma visita ao banco. */
export const bankVisitHours = config.visitHours;

/** Horas que a próxima operação custa: a primeira da visita paga `visitHours`, as seguintes são grátis. */
export function bankHours(player: Pick<PlayerState, "bankVisitPaid">): number {
  return player.bankVisitPaid ? 0 : bankVisitHours;
}

/** Quanto ainda dá para pedir emprestado (zero com a dívida no teto). */
export function borrowRoom(player: Pick<PlayerState, "debt">): number {
  return Math.max(0, debtCap - player.debt);
}

/** A dívida chegou ao teto: só se compra comida e se paga dívida. */
export function atDebtCap(player: Pick<PlayerState, "debt">): boolean {
  return player.debt >= debtCap;
}

/** Maior valor que a operação aceita agora (ignora lugar e horas); 0 quando não há o que fazer. */
export function bankMax(player: Pick<PlayerState, "cash" | "bank" | "debt">, op: BankOp): number {
  const roomCash = balance.limits.cash.max - player.cash;
  switch (op) {
    case "deposit":
      return Math.max(0, Math.min(player.cash, balance.limits.bank.max - player.bank));
    case "withdraw":
      return Math.max(0, Math.min(player.bank, roomCash));
    case "borrow":
      return Math.max(0, Math.min(borrowRoom(player), roomCash));
    case "repay":
      return Math.max(0, Math.min(player.cash, player.debt));
  }
}

/**
 * Por que a operação não pode ser feita agora (ou `null`). Ordem fixa, igual na interface: operação conhecida → lugar →
 * valor (inteiro positivo) → dinheiro (mão, banco, teto, dívida) → horas.
 */
export function bankBlocker(player: BankActor, op: BankOp, amount: number): BankRejection | null {
  if (!bankOps.includes(op)) return "unknown_op";
  if (player.placeId !== bankPlaceId) return "wrong_place";
  if (!Number.isInteger(amount) || amount <= 0) return "invalid_amount";
  switch (op) {
    case "deposit":
      if (amount > player.cash) return "insufficient_money";
      if (player.bank + amount > balance.limits.bank.max) return "invalid_amount";
      break;
    case "withdraw":
      if (amount > player.bank) return "insufficient_bank";
      if (player.cash + amount > balance.limits.cash.max) return "invalid_amount";
      break;
    case "borrow":
      if (amount > borrowRoom(player)) return "debt_cap";
      if (player.cash + amount > balance.limits.cash.max) return "invalid_amount";
      break;
    case "repay":
      if (amount > player.debt) return "exceeds_debt";
      if (amount > player.cash) return "insufficient_money";
      break;
  }
  if (player.hours < bankHours(player)) return "insufficient_hours";
  return null;
}

/** Aplica a operação (a regra já a aceitou). Devolve o jogador com as horas cobradas e a visita marcada como paga. */
export function applyBank<P extends PlayerState>(player: P, op: BankOp, amount: number): P {
  const paid = { ...player, hours: player.hours - bankHours(player), bankVisitPaid: true };
  switch (op) {
    case "deposit":
      return { ...paid, cash: clampCash(player.cash - amount), bank: clampBank(player.bank + amount) };
    case "withdraw":
      return { ...paid, cash: clampCash(player.cash + amount), bank: clampBank(player.bank - amount) };
    case "borrow":
      return { ...paid, cash: clampCash(player.cash + amount), debt: clampDebt(player.debt + amount) };
    case "repay":
      return { ...paid, cash: clampCash(player.cash - amount), debt: clampDebt(player.debt - amount) };
  }
}

/** Juros de uma semana sobre uma dívida: arredondados para cima (dívida pequena também rende). */
export function interestOn(debt: number): number {
  return debt <= 0 ? 0 : Math.ceil((debt * weeklyInterestBps) / 10_000);
}

/** Soma os juros da semana à dívida, sem passar do teto. Devolve o jogador e os juros realmente cobrados. */
export function accrueInterest<P extends PlayerState>(player: P): { readonly player: P; readonly interest: number } {
  const debt = clampDebt(player.debt + interestOn(player.debt));
  return { player: { ...player, debt }, interest: debt - player.debt };
}

/** De onde saiu uma cobrança. */
export interface ChargeSplit {
  readonly fromBank: number;
  readonly fromCash: number;
  /** O que faltou e virou dívida (já sem o que passaria do teto). */
  readonly toDebt: number;
}

/**
 * Ponto de cobrança de contas que o jogador não escolhe (aluguel, internação): primeiro do banco, depois da mão, e o que
 * faltar vira dívida, sem passar do teto (o que passaria dele não é cobrado).
 */
export function charge<P extends PlayerState>(player: P, amount: number): { readonly player: P; readonly split: ChargeSplit } {
  const owed = Math.max(0, amount);
  const fromBank = Math.min(player.bank, owed);
  const fromCash = Math.min(player.cash, owed - fromBank);
  const debt = clampDebt(player.debt + (owed - fromBank - fromCash));
  return {
    player: { ...player, bank: player.bank - fromBank, cash: player.cash - fromCash, debt },
    split: { fromBank, fromCash, toDebt: debt - player.debt },
  };
}
