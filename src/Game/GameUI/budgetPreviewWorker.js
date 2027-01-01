/*! Open Historia — local monthly and quarterly budget estimates. AGPL-3.0-or-later. */
import { budgetCalculator } from "./budgetCalculator.js";

const calculate = budgetCalculator();
self.onmessage = ({ data }) => calculate(data, answer => self.postMessage(answer));
