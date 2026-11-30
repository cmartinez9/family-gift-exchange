export function pinProblem(pin: string, confirmation: string) {
  if (!/^[0-9]{4}$/.test(pin)) return "pinLength";
  if (pin !== confirmation) return "pinMatch";
  if (/^([0-9])\1\1\1$/.test(pin) || /^([0-9]{2})\1$/.test(pin)
    || "0123456789012".includes(pin) || "9876543210987".includes(pin)
    || ["0852", "2580", "6969"].includes(pin)) return "pinPattern";
  return null;
}
