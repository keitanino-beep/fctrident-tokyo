// Fee item keys of a charge. 月会費 uses the division itself ('sosaichi'); 頭金 uses 'dep_' + division.
// (Kept in its own file: old copies of labels.js / fees.js in a browser cache must not break the page.)
import { DIVISIONS, DIVISION_LABEL } from './labels.js';

const DEP = 'dep_';
export const DEPOSIT_KEYS = DIVISIONS.map((d) => DEP + d);
export const FEE_KEYS = [...DIVISIONS, ...DEPOSIT_KEYS];

export const isDeposit = (key) => key.startsWith(DEP);
export const feeDivision = (key) => (isDeposit(key) ? key.slice(DEP.length) : key);
export const feeKind = (key) => (isDeposit(key) ? '頭金' : '月会費');
export const feeLabel = (key) => `${DIVISION_LABEL[feeDivision(key)]} ${feeKind(key)}`;
