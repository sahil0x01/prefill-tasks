import { Privacy, Terms } from "./Legal";

export function Legal({ which }: { which: "terms" | "privacy" }) {
  return which === "terms" ? <Terms /> : <Privacy />;
}
