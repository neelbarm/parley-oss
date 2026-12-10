// Ownership: The old Library address — it is Playground now. Kept so an old link or home-screen
// bookmark lands somewhere.
import { Redirect } from "expo-router";

export default function Library() {
  return <Redirect href="/playground" />;
}
