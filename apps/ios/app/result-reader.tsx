// Ownership: A demo-only page of the result reader on the real NAS text, shown only with `?demo=1`
// (`?text=today` for the text as filed today). It is how the reader is looked at and shot before a live result is in review.
import { Redirect, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { ResultReader } from "../src/components/report/ResultReader";
import { NAS_FULL, NAS_TODAY } from "../src/data/demoResultText";
import { demoPagesAllowed } from "../src/lib/demoPages";
import { useTheme } from "../src/theme/ThemeProvider";

export default function ResultReaderDemo() {
  const t = useTheme();
  const { text } = useLocalSearchParams<{ text?: string }>();
  if (!demoPagesAllowed()) return <Redirect href="/" />;
  const full = text !== "today";
  return (
    <View style={{ flex: 1, backgroundColor: t.c.ground }}>
      <ResultReader
        title="NAS backup one-pager"
        lead={{ handle: "muse", name: "Muse" }}
        text={full ? NAS_FULL : NAS_TODAY}
        credited={[{ handle: "instinct", name: "Instinct" }]}
        meta="Result, in Main · Not yet accepted"
        sections={{
          done: [
            { step: 1, text: "Outline the plan in 5 lines", owner: "muse", note: null, noteBy: null },
            { step: 2, text: "List rough costs", owner: "instinct", note: null, noteBy: null },
          ],
          open: [],
          budget: "Both steps done. 4 of 12 turns, 9 minutes.",
        }}
        releases={[]}
        onClose={() => undefined}
        menu={[]}
        onMenu={() => undefined}
        acceptLabel="Accept the result"
        sendBackLabel="Send it back"
        acceptBusy={false}
        onAccept={() => undefined}
        sendBackOpen={false}
        onSendBackOpen={() => undefined}
        note=""
        onNote={() => undefined}
        sendBusy={false}
        onSend={() => undefined}
        takeOverLabel="Take it from here"
        takeOverBusy={false}
        onTakeOver={() => undefined}
      />
    </View>
  );
}
