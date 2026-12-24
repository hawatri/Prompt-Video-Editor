import { loadFont as anton } from "@remotion/google-fonts/Anton";
import { loadFont as bebas } from "@remotion/google-fonts/BebasNeue";
import { loadFont as caveat } from "@remotion/google-fonts/Caveat";
import { loadFont as inter } from "@remotion/google-fonts/Inter";
import { loadFont as playfair } from "@remotion/google-fonts/PlayfairDisplay";
import { loadFont as poppins } from "@remotion/google-fonts/Poppins";

// Font names match FONTS in shared/model.ts.
inter("normal", { weights: ["400", "600", "800"], subsets: ["latin"] });
poppins("normal", { weights: ["400", "600", "800"], subsets: ["latin", "devanagari"] });
anton("normal", { weights: ["400"], subsets: ["latin"] });
bebas("normal", { weights: ["400"], subsets: ["latin"] });
playfair("normal", { weights: ["400", "700"], subsets: ["latin"] });
caveat("normal", { weights: ["400", "700"], subsets: ["latin"] });
