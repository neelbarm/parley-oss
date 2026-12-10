// Ownership: The Dynamic Type factor on iPhone. Native Text already scales itself (prose passes no cap), so slips only
// read the factor to decide their width; `textFactor` is 1 because nothing needs multiplying by hand.
import { useWindowDimensions } from "react-native";

export type FontScale = {
  /** The system text size over the default (1 at Large). */
  scale: number;
  /** What slip text multiplies its size by: 1 on iPhone (RN scales Text), the scale on the web. */
  textFactor: number;
};

export function useFontScale(): FontScale {
  const { fontScale } = useWindowDimensions();
  return { scale: fontScale || 1, textFactor: 1 };
}
