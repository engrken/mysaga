export type LearningSection = {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  steps?: { title: string; detail: string }[];
  note?: string;
};

export type LearningArticle = {
  slug: string;
  title: string;
  excerpt: string;
  category: string;
  readTime: string;
  references: { title: string; url: string }[];
  level: "Beginner" | "Intermediate";
  featured: boolean;
  intro: string;
  sections: LearningSection[];
  takeaway: string;
};

export const learningEditorialAttribution = {
  author: "TODO(author): confirm a named human author and relevant credentials",
  published: "TODO(editor): verify the original publication date",
  updated: "TODO(editor): record the latest substantive technical review date"
};

export const learningTopics = [
  { name: "Electronics Fundamentals", description: "Build intuition for the components and measurements behind every circuit.", color: "blue" },
  { name: "Digital Electronics", description: "Make logic gates, number systems, and digital design feel practical.", color: "violet" },
  { name: "Communications Engineering", description: "Understand how information travels through real-world channels.", color: "cyan" },
  { name: "Embedded Systems & IoT", description: "Turn code and circuits into useful, connected devices.", color: "amber" },
  { name: "Engineering How-To Guides", description: "Practical lab habits, calculations, troubleshooting, and project skills.", color: "green" }
] as const;

export const learningArticles: LearningArticle[] = [
  {
    slug: "voltage-current-resistance-ohms-law",
    title: "Voltage, Current, and Resistance: A Clear Guide to Ohm’s Law",
    excerpt: "Stop memorizing V = IR like a magic spell. Understand what each quantity does, how they relate, and how to solve your first circuit confidently.",
    category: "Electronics Fundamentals", readTime: "7 min read", references: [{"title":"OpenStax — Ohm’s Law","url":"https://openstax.org/books/university-physics-volume-2/pages/9-4-ohms-law"}], level: "Beginner", featured: true,
    intro: "If circuits feel like a collection of mysterious symbols, start here. Voltage, current, and resistance are the three ideas that make a huge part of basic circuit analysis easier to reason about.",
    sections: [
      { heading: "Think of a circuit as a controlled path", paragraphs: ["Voltage is the electrical potential difference between two points. It is the energy available per unit of charge to move through a circuit. Current is the rate at which electric charge flows. Resistance describes how strongly a component opposes that flow.", "A useful water analogy can help you begin: voltage is like pressure difference, current is like flow rate, and resistance is like a restriction in the pipe. The analogy is not perfect, but it gives you a mental picture before you work with equations."] },
      { heading: "The equation that connects them", paragraphs: ["Ohm’s law is V = I × R. Voltage (V) is measured in volts, current (I) in amperes, and resistance (R) in ohms. Rearrange it when you need a different unknown: I = V/R and R = V/I."], bullets: ["A 12 V source across a  six-ohm resistor produces 2 A in the ideal model.", "If 0.5 A flows through a 20 Ω resistor, the voltage across it is 10 V.", "Keep units beside every value. They are your first defense against a wrong answer."] },
      { heading: "A quick worked example", steps: [{ title: "Write what is known", detail: "A 9 V battery is connected across a 1 kΩ resistor. Find the ideal current." }, { title: "Choose the relationship", detail: "I = V/R. Convert 1 kΩ to 1,000 Ω before calculating." }, { title: "Substitute and solve", detail: "I = 9/1,000 = 0.009 A = 9 mA." }, { title: "Check whether it makes sense", detail: "A relatively large resistance limits current, so a small current is reasonable." }] },
      { heading: "Where students usually slip", bullets: ["Mixing kilo-ohms with ohms without converting.", "Using the total source voltage when the question asks for the voltage across one component in a series or parallel network.", "Treating an ideal calculation as a guarantee that a real component will behave exactly the same. Component tolerance, temperature, and source limits matter."] },
      { heading: "Practice check", paragraphs: ["Try this: an ideal 6 V source is connected across a 2 kΩ resistor. Calculate the current and power dissipation.","Worked answer: I = V/R = 6/2,000 = 3 mA. Power is P = V × I = 6 × 0.003 = 18 mW. Before building a real circuit, also check the resistor's tolerance, power rating, source capability, and actual circuit conditions."] }
    ],
    takeaway: "Before reaching for a formula, label the known quantities, convert units, select the relationship, and check whether the answer is physically reasonable."
  },
  {
    slug: "resistors-series-parallel-voltage-divider",
    title: "Series vs. Parallel Resistors: The Shortcut to Predicting What Your Circuit Will Do",
    excerpt: "Learn the patterns behind equivalent resistance, current paths, and voltage division—with examples you can sketch before touching a calculator.",
    category: "Electronics Fundamentals", readTime: "8 min read", references: [{"title":"OpenStax — Resistors in Series and Parallel","url":"https://openstax.org/books/university-physics-volume-2/pages/10-2-resistors-in-series-and-parallel"}], level: "Beginner", featured: false,
    intro: "Two resistor networks can use the same components and still behave very differently. The secret is recognizing whether components share one current path or the same two connection nodes.",
    sections: [
      { heading: "Series: one path, shared current", paragraphs: ["Resistors are in series when they are connected end-to-end with no branching node between them. The same current passes through each resistor, and the voltage drops add. Equivalent resistance is the sum: Rₑq = R₁ + R₂ + … ."], bullets: ["A 100 Ω and 220 Ω resistor in series give 320 Ω.", "Adding another series resistor increases total resistance and reduces current for a fixed ideal source."] },
      { heading: "Parallel: shared nodes, multiple paths", paragraphs: ["Resistors are in parallel when both ends of each resistor connect to the same two nodes. Each branch has the same voltage, while the source current divides among branches. For two resistors, Rₑq = (R₁ × R₂)/(R₁ + R₂). For several branches, add reciprocals."], bullets: ["A 100 Ω resistor in parallel with another 100 Ω resistor gives 50 Ω.", "The equivalent resistance of ordinary positive resistors in parallel is smaller than the smallest branch resistance."] },
      { heading: "Use a voltage divider carefully", paragraphs: ["For two series resistors across a source, the voltage across the lower resistor is Vout = Vin × R₂/(R₁ + R₂). This simple divider assumes the output is not significantly loaded. Connecting a load in parallel with R₂ changes the effective lower resistance and therefore changes Vout."] },
      { heading: "A repeatable analysis routine", steps: [{ title: "Mark the nodes", detail: "Use dots and labels to identify which points are electrically the same node." }, { title: "Find series and parallel groups", detail: "Do not decide based only on how components look on the page; follow the actual connections." }, { title: "Reduce one group at a time", detail: "Replace a clear series or parallel group with its equivalent resistance." }, { title: "Check the limits", detail: "Series equivalents should grow; parallel equivalents should shrink below the smallest branch." }] },
      { heading: "Practice check", paragraphs: ["Try this: a 12 V ideal source drives a 1 kΩ resistor in series with a 2 kΩ resistor. Find the current and the voltage across the 2 kΩ resistor.","Worked answer: total resistance is 3 kΩ, so current is 4 mA. The 2 kΩ resistor has an 8 V drop. A load connected across the output is in parallel with the 2 kΩ resistor and changes the divider ratio; calculate the loaded equivalent resistance before assuming the output remains 8 V."] }
    ],
    takeaway: "Topology comes before arithmetic. Trace the nodes first, then choose the series or parallel formula."
  },
  {
    slug: "logic-gates-truth-tables",
    title: "Logic Gates Without the Headache: Read Truth Tables Like a Digital Designer",
    excerpt: "AND, OR, NOT, NAND, NOR, and XOR explained with everyday decision rules and a simple method for building truth tables.",
    category: "Digital Electronics", readTime: "7 min read", references: [{"title":"All About Circuits — Digital Circuits Textbook","url":"https://www.allaboutcircuits.com/textbook/digital/"}], level: "Beginner", featured: true,
    intro: "Digital electronics becomes easier when you stop seeing logic gates as symbols to memorize and start seeing them as rules that turn input conditions into an output.",
    sections: [
      { heading: "Start with binary inputs", paragraphs: ["In basic positive logic, 1 represents the HIGH logic state and 0 represents LOW. A truth table lists every possible input combination and the output produced by the circuit. With n independent binary inputs, there are 2ⁿ possible combinations."] },
      { heading: "Six gates worth knowing", bullets: ["AND: output is 1 only when every input is 1.", "OR: output is 1 when at least one input is 1.", "NOT: reverses a single input.", "NAND: opposite of AND; output is 0 only when all inputs are 1.", "NOR: opposite of OR; output is 1 only when all inputs are 0.", "XOR: output is 1 when the two inputs are different."] },
      { heading: "Build a two-input truth table", paragraphs: ["For inputs A and B, list 00, 01, 10, and 11. Evaluate the gate rule one row at a time. For XOR, the outputs are 0, 1, 1, and 0 respectively. Do not skip a row just because it looks repetitive; systematic enumeration prevents missed cases."] },
      { heading: "A practical design example", paragraphs: ["Imagine a simple warning indicator that should turn on only when a door sensor is active and the system is armed. If A means armed and B means door open, an AND gate models the condition: alarm = A · B. A real product would also need suitable sensor conditioning, power design, and safety review."] },
      { heading: "Practice check", paragraphs: ["Try this: for inputs A = 1 and B = 0, determine the outputs of AND, OR, XOR, and NOT A.","Worked answer: AND = 0 because both inputs are not 1; OR = 1 because at least one input is 1; XOR = 1 because the inputs differ; NOT A = 0 because inversion changes A from 1 to 0. State input order in a truth table, and distinguish the Boolean function from the voltage levels used to represent logic states in a physical circuit."] }
    ],
    takeaway: "Write the input combinations first, then apply the gate’s rule. Truth tables are a reliable bridge between a verbal requirement and a logic circuit."
  },
  {
    slug: "binary-hexadecimal-conversion",
    title: "Binary to Decimal to Hex: A Fast Conversion Method for Microcontroller Students",
    excerpt: "Registers, memory addresses, and bit masks become less intimidating when you can move between number systems without guesswork.",
    category: "Digital Electronics", readTime: "6 min read", references: [{"title":"All About Circuits — Numbers and Symbols","url":"https://www.allaboutcircuits.com/textbook/digital/chpt-1/numbers-and-symbols/"},{"title":"All About Circuits — Conversion from Decimal Numeration","url":"https://www.allaboutcircuits.com/textbook/digital/chpt-1/conversion-from-decimal-numeration/"}], level: "Beginner", featured: false,
    intro: "Microcontrollers speak in bits, datasheets often use hexadecimal, and humans usually count in decimal. Being comfortable with all three makes debugging and digital design much faster.",
    sections: [
      { heading: "Why base matters", paragraphs: ["Decimal is base 10, binary is base 2, and hexadecimal is base 16. A number’s value depends on its place weights. In binary, positions from right to left represent powers of two: 1, 2, 4, 8, 16, and so on."] },
      { heading: "Binary to decimal", steps: [{ title: "Write the place values", detail: "For 101101₂, align 32, 16, 8, 4, 2, 1 beneath the digits." }, { title: "Keep only the active places", detail: "The 1 digits select 32, 8, 4, and 1." }, { title: "Add them", detail: "32 + 8 + 4 + 1 = 45₁₀." }] },
      { heading: "Binary to hexadecimal", paragraphs: ["Group binary digits into sets of four from the right. Pad the leftmost group with zeros if needed. Each four-bit group maps to one hexadecimal digit from 0 to F. For example, 0010 1101₂ becomes 2D₁₆."], bullets: ["One hexadecimal digit represents exactly four bits.", "Two hexadecimal digits represent one byte (eight bits).", "Use a leading 0 when a byte display must preserve all eight bits, such as 0000 1010 = 0A."] },
      { heading: "Where this shows up", paragraphs: ["You will encounter hexadecimal in register values, memory addresses, color codes, communication frames, and bit masks. When reading a datasheet, check whether a value is written in decimal, binary, or hexadecimal before interpreting it."] },
      { heading: "Practice check", paragraphs: ["Try this: convert the eight-bit binary value 1101 0110 to hexadecimal and decimal.","Worked answer: group the bits into nibbles: 1101 is D and 0110 is 6, so the hexadecimal value is D6. In decimal, D6₁₆ = 13 × 16 + 6 = 214. Keep bit groups aligned from the right, adding leading zeroes as needed so each hexadecimal digit represents four bits."] }
    ],
    takeaway: "For hex conversion, group bits in fours. For decimal conversion, multiply each bit by its power-of-two place value and add."
  },
  {
    slug: "am-fm-modulation-explained",
    title: "AM vs. FM: What Actually Changes When a Radio Signal Carries Your Audio?",
    excerpt: "A clear, engineering-friendly explanation of amplitude and frequency modulation, bandwidth trade-offs, noise, and where each is used.",
    category: "Communications Engineering", readTime: "8 min read", references: [{"title":"All About Circuits — Comparing AM, FM, and Phase Modulation","url":"https://www.allaboutcircuits.com/textbook/radio-frequency-analysis-design/radio-frequency-modulation/comparing-and-contrasting-amplitude-frequency-and-phase-modulation/"}], level: "Beginner", featured: true,
    intro: "A microphone produces a message signal, but sending that low-frequency audio directly over a practical radio link is often unsuitable. Modulation places information onto a higher-frequency carrier so it can be transmitted through a channel.",
    sections: [
      { heading: "The carrier and the message", paragraphs: ["A carrier is a periodic signal whose property is varied according to the information signal. Modulation lets a transmitter use an allocated radio-frequency band and supports practical antenna dimensions and channel sharing."] },
      { heading: "Amplitude modulation (AM)", paragraphs: ["In conventional AM, the carrier amplitude varies with the message while its frequency remains centered around the carrier frequency. A basic AM signal has a carrier component and upper and lower sidebands. For a single-tone message, the approximate bandwidth is twice the highest message frequency."], bullets: ["AM receivers can be relatively simple.", "Amplitude noise can affect the received signal.", "Overmodulation can distort the envelope and should be avoided."] },
      { heading: "Frequency modulation (FM)", paragraphs: ["In FM, the instantaneous carrier frequency varies with the message amplitude while the carrier amplitude is ideally constant. FM can offer better noise performance in suitable systems, but it generally uses more bandwidth than conventional AM for comparable audio service."], bullets: ["FM receivers can use amplitude limiting to reduce some amplitude noise.", "The required bandwidth depends on frequency deviation and message bandwidth.", "The capture effect and pre-emphasis/de-emphasis are useful concepts in practical FM systems."] },
      { heading: "How to compare them in an exam", bullets: ["Ask what carrier property changes: amplitude for AM, instantaneous frequency for FM.", "Compare bandwidth using the system assumptions given in the problem.", "Discuss noise, receiver complexity, power distribution, and spectrum use—not just sound quality.", "Remember that real broadcast allocations and regulations vary by country and service."] },
      { heading: "Practice check", paragraphs: ["Try this: a carrier amplitude stays nearly constant while its instantaneous frequency moves above and below the unmodulated carrier frequency in step with the message.","Worked answer: that describes frequency modulation (FM). The information is represented by frequency deviation rather than the carrier's amplitude envelope. In AM, the message changes carrier amplitude. Real receiver performance also depends on noise, bandwidth, deviation, filtering, and circuit design."] }
    ],
    takeaway: "AM changes carrier amplitude; FM changes instantaneous frequency. The best choice depends on bandwidth, noise, power, cost, and the application."
  },
  {
    slug: "sampling-nyquist-aliasing",
    title: "Sampling and Aliasing: Why Your Digital Signal Can Lie to You",
    excerpt: "Understand the Nyquist idea, sampling rate, reconstruction, and the practical reason engineers use anti-aliasing filters.",
    category: "Communications Engineering", readTime: "8 min read", references: [{"title":"National Instruments — Bandwidth, Nyquist Sampling Theorem, and Aliasing","url":"https://www.ni.com/en/shop/data-acquisition/measurement-fundamentals/analog-fundamentals/acquiring-an-analog-signal--bandwidth--nyquist-sampling-theorem-.html"}], level: "Intermediate", featured: false,
    intro: "When an analog signal is converted into digital samples, the sampling process must capture enough information to represent the signal’s frequency content. Sampling too slowly can make a high-frequency signal appear to be a different, lower frequency.",
    sections: [
      { heading: "What sampling does", paragraphs: ["Sampling measures a continuous-time signal at discrete time intervals. The sampling frequency fs is the number of samples per second, measured in samples per second or hertz. The sample interval is Ts = 1/fs."] },
      { heading: "The Nyquist condition", paragraphs: ["For a band-limited signal with highest frequency component fmax, ideal reconstruction requires a sampling frequency greater than twice fmax. This is the basic Nyquist sampling condition. Practical systems need margin and account for filter transition bands, clock tolerance, and non-ideal components."] },
      { heading: "Aliasing in plain language", paragraphs: ["If the sampling rate is too low, different analog frequencies can produce the same sampled sequence. The result is aliasing: the digital system may interpret a high-frequency component as a lower-frequency one. Once aliased, the original component cannot generally be recovered by ordinary digital filtering alone."] },
      { heading: "A practical prevention checklist", steps: [{ title: "Know your signal bandwidth", detail: "Identify the highest frequency that must be preserved." }, { title: "Choose a suitable sample rate", detail: "Set the rate above twice the highest frequency, with practical design margin." }, { title: "Filter before the ADC", detail: "Use an analog anti-aliasing low-pass filter to attenuate frequencies that could fold into the band of interest." }, { title: "Validate the whole chain", detail: "Check filter response, ADC input range, sample clock quality, and the digital processing assumptions." }] },
      { heading: "Practice check", paragraphs: ["Try this: a measurement system must preserve a signal whose highest frequency component of interest is 3 kHz. What does the ideal Nyquist condition say about sampling rate?","Worked answer: the sampling frequency must be greater than 6 kSamples/s under the ideal theorem. A practical system normally adds margin and uses an analog anti-aliasing filter before the ADC to attenuate components above the intended bandwidth. Increasing the digital sample rate after aliasing has occurred cannot reconstruct the original out-of-band signal."] }
    ],
    takeaway: "Sampling is not simply taking more readings. You must control the signal bandwidth before conversion so unwanted frequencies do not alias into your measurement."
  },
  {
    slug: "arduino-sensor-first-project",
    title: "Your First Microcontroller Sensor Project: From Breadboard to a Reliable Reading",
    excerpt: "A beginner-friendly workflow for wiring a sensor, reading data, checking the datasheet, and avoiding the mistakes that waste lab time.",
    category: "Embedded Systems & IoT", readTime: "9 min read", references: [{"title":"Arduino — Built-in Examples","url":"https://docs.arduino.cc/built-in-examples/"},{"title":"Arduino Language Reference — analogRead()","url":"https://docs.arduino.cc/language-reference/en/functions/analog-io/analogRead/"}], level: "Beginner", featured: true,
    intro: "A sensor project is a great first step into embedded systems—but a working sketch is only part of the job. Reliable results come from understanding the electrical interface, wiring, timing, and measurement limits.",
    sections: [
      { heading: "Before wiring: identify the interface", bullets: ["Analog output: produces a voltage that an ADC can measure within its allowed input range.", "Digital output: provides logic states, sometimes with a threshold or open-drain requirement.", "I²C or SPI: uses a defined digital bus and requires the correct pins, addressing, and timing.", "UART: sends serial data using agreed baud rate and framing."] },
      { heading: "Read the datasheet first", paragraphs: ["Check supply voltage, operating current, pinout, output range, logic levels, communication protocol, and recommended wiring. Never assume a sensor module is 5 V tolerant just because its breakout board has a VCC pin. Confirm the exact module documentation."] },
      { heading: "A safe bring-up sequence", steps: [{ title: "Inspect the board", detail: "Identify ground, supply, signal pins, and any regulator or level shifter." }, { title: "Power off while wiring", detail: "Connect common ground and the correct supply. Avoid moving wires while powered." }, { title: "Run a minimal test", detail: "Read one value at a known interval and print it to the serial monitor." }, { title: "Compare against reality", detail: "Check expected range, repeatability, and response when the physical quantity changes." }, { title: "Add error handling", detail: "Detect missing devices, out-of-range values, and invalid readings before using the data." }] },
      { heading: "Common causes of strange readings", bullets: ["No common ground between sensor and controller when the interface requires one.", "Wrong pin mapping or swapped SDA/SCL lines.", "Power supply noise, long wires, or poor breadboard contacts.", "ADC input above the controller's allowed voltage.", "Incorrect sensor library, address, or timing configuration."] },
      { heading: "Practice check", paragraphs: ["Try this: on a board configured for a 10-bit ADC and a 5.00 V reference, an analog input returns a count of 512. Estimate the input voltage.","Worked answer: using Vinput ≈ count × Vref / 1023 gives about 2.50 V. This example is specific to the stated ADC resolution and reference. Other boards and settings need their documented scale and input limits; check the board reference before wiring a sensor."] }
    ],
    takeaway: "A reliable sensor project starts with the datasheet and a controlled bring-up—not with copying a large code example and hoping the wiring is right."
  },
  {
    slug: "iot-device-security-basics",
    title: "Before You Connect It to Wi-Fi: 8 Security Habits for Student IoT Projects",
    excerpt: "A small connected device can expose more than you expect. Build safer habits into your prototype before it leaves the lab bench.",
    category: "Embedded Systems & IoT", readTime: "7 min read", references: [{"title":"Cyber Security Agency of Singapore — IoT Security Advisory","url":"https://www.csa.gov.sg/alerts-and-advisories/advisories/ad-2024-012/"}], level: "Intermediate", featured: false,
    intro: "IoT projects combine physical devices, networks, cloud services, and user data. A prototype that works in a classroom can become risky when it is reachable from a shared network or the public internet.",
    sections: [
      { heading: "Treat credentials as secrets", bullets: ["Do not publish Wi-Fi passwords, API keys, tokens, or private certificates in public repositories.", "Use environment variables or a protected secrets store for server-side credentials.", "If a key is exposed, revoke or rotate it; deleting the visible line from a later commit is not enough."] },
      { heading: "Reduce what the device can access", paragraphs: ["Give each device only the network access and permissions it needs. Avoid exposing debug consoles, open administrative ports, or broad cloud credentials. Separate prototype devices from sensitive school or home networks where possible."] },
      { heading: "Protect data in transit and at rest", bullets: ["Use authenticated, encrypted connections such as HTTPS or properly configured TLS.", "Do not send personal data when an anonymous device identifier or aggregate measurement is enough.", "Store only the data required for the project and define when it will be deleted."] },
      { heading: "A pre-demo security checklist", steps: [{ title: "Change defaults", detail: "Replace default passwords and disable unused services." }, { title: "Update dependencies", detail: "Use supported firmware and libraries; record versions for reproducibility." }, { title: "Validate inputs", detail: "Reject unexpected commands, malformed payloads, and out-of-range values." }, { title: "Plan failure behavior", detail: "Decide what happens if Wi-Fi, cloud access, or the sensor fails." }, { title: "Test access boundaries", detail: "Verify that one user or device cannot control another device without authorization." }] },
      { heading: "Practice check", paragraphs: ["Try this: a team discovers that its Wi-Fi password has been committed to a public source repository. Removing the line in a new commit is not enough. What should it do?","Worked answer: treat the credential as exposed, revoke or rotate it at the access point, update the device and dependent services, and inspect repository history and logs for misuse. Then move secrets out of source control, restrict device permissions, update firmware, and document recovery. A deleted line does not invalidate a credential that may already have been copied."] }
    ],
    takeaway: "A secure IoT prototype is designed with least privilege, protected credentials, encrypted communication, minimal data collection, and safe failure behavior."
  },
  {
    slug: "use-multimeter-without-blowing-fuse",
    title: "How to Use a Digital Multimeter Without Blowing Its Fuse (or Your Lab Grade)",
    excerpt: "A practical bench guide to voltage, resistance, and current measurements—plus the one habit that prevents a common beginner mistake.",
    category: "Engineering How-To Guides", readTime: "8 min read", references: [{"title":"Fluke — How to Use a Multimeter","url":"https://www.fluke.com/en-us/learn/blog/maintenance-monitoring/how-to-use-a-multimeter-guide"}], level: "Beginner", featured: true,
    intro: "A digital multimeter is one of the most useful tools in an electronics laboratory. It is also easy to misuse if you select the wrong input jack or measurement mode. Build a safe routine before probing a live circuit.",
    sections: [
      { heading: "Know the three common measurements", bullets: ["Voltage: measured across two points; the meter is connected in parallel with the part or source.", "Resistance: measured across an isolated, unpowered component or circuit section. Discharge capacitors first and follow lab procedures.", "Current: measured in series so the circuit current passes through the meter. The current jack and fuse rating must match the expected measurement."] },
      { heading: "The current-measurement trap", paragraphs: ["Never place a meter set to current directly across a battery or voltage source. In current mode, the meter presents a low-resistance path. Connecting it across a source can create a short circuit and blow the meter fuse or damage equipment."] },
      { heading: "A safe measurement routine", steps: [{ title: "Inspect the meter and leads", detail: "Check insulation, probe condition, fuse status, and the meter's CAT and voltage/current ratings." }, { title: "Select the function first", detail: "Choose AC or DC, voltage, resistance, or current before touching the probes to the circuit." }, { title: "Use the correct jack", detail: "Voltage, resistance, and continuity usually use the V/Ω jack. Current uses the designated fused current jack." }, { title: "Start with a suitable range", detail: "If the meter is not autoranging, begin with a range above the expected value." }, { title: "Connect correctly", detail: "Voltage in parallel; current in series; resistance only on an unpowered, safely discharged circuit." }, { title: "Return the lead", detail: "After current measurement, move the red lead back to the voltage/resistance jack to prevent the next accidental short." }] },
      { heading: "Safety is part of the measurement", paragraphs: ["Do not probe mains or high-energy circuits unless you are trained, authorized, and using appropriately rated equipment and procedures. A meter's CAT rating, probe rating, fuse type, and measurement limits matter. When uncertain, stop and ask your laboratory instructor or supervisor."] },
      { heading: "Practice check", paragraphs: ["Try this: you need to measure voltage across a powered 12 V DC load, then measure current flowing through it. How is the meter connected?","Worked answer: measure voltage with the black lead in COM, red lead in V/Ω, DC voltage selected, and probes across the load (parallel). To measure current, de-energize the circuit before moving the lead to the correctly fused current jack, select a suitable range, and insert the meter in series. Follow the meter's input, fuse, and safety-category ratings."] }
    ],
    takeaway: "Remember the golden rule: voltage is measured in parallel, current in series, and resistance on a safely de-energized circuit. Put the red lead back in the V/Ω jack after current tests."
  },
  {
    slug: "troubleshoot-dead-breadboard-circuit",
    title: "The Circuit Is Not Working. Now What? A 7-Step Breadboard Troubleshooting Method",
    excerpt: "Replace random rewiring with a calm, repeatable fault-finding process that helps you find the problem and explain your fix.",
    category: "Engineering How-To Guides", readTime: "9 min read", references: [{"title":"SparkFun — How to Use a Breadboard","url":"https://learn.sparkfun.com/tutorials/how-to-use-a-breadboard"}], level: "Beginner", featured: false,
    intro: "A circuit that does not work is not a failed laboratory session—it is a debugging problem. The fastest route to a solution is usually to test one assumption at a time.",
    sections: [
      { heading: "Start with the simplest checks", steps: [{ title: "Re-read the target", detail: "Confirm what the circuit should do, the expected input, and the expected output." }, { title: "Check the power rails", detail: "Measure supply voltage at the breadboard, not only at the power source. Verify polarity and current limits." }, { title: "Confirm common ground", detail: "Check that modules and the controller share the reference required by the interface." }, { title: "Trace the wiring", detail: "Compare each connection with the schematic and breadboard row layout. Remember that many breadboards split their power rails." }, { title: "Check component orientation", detail: "Verify LED polarity, diode direction, transistor pinout, IC notch, and polarized capacitor markings." }, { title: "Measure at intermediate nodes", detail: "Work from source to load. Find the first point where the measured value differs from the expected value." }, { title: "Change one thing at a time", detail: "Record the fault, the test, the result, and the correction so the fix is reproducible." }] },
      { heading: "Use a fault table", bullets: ["Symptom: LED never lights. Check supply, polarity, resistor value, pin assignment, and code state.", "Symptom: microcontroller repeatedly resets. Check supply stability, current demand, wiring shorts, and startup code.", "Symptom: sensor value is fixed. Check interface wiring, address, pin mode, library setup, and whether the physical input is changing.", "Symptom: output is noisy. Check grounding, wiring length, decoupling, sampling, and measurement setup."] },
      { heading: "Document the engineering process", paragraphs: ["A good lab note records the original symptom, circuit revision, measurements, likely cause, corrective action, and final verification. That record is more useful than writing only “fixed wiring.” It shows how you reasoned and helps another person reproduce the result."] },
      { heading: "Practice check", paragraphs: ["Try this: an LED circuit does not light, and the supply is correct at the source, but voltage at the far end of the breadboard power rail is zero. What should you inspect?","Worked answer: check whether the power rail is split or a jumper is missing between rail sections. Then verify the supply at the board, ground continuity, LED polarity, resistor connection, and component rows. Measure one point at a time from the source toward the LED and record the first measurement that differs from expected before changing the wiring."] }
    ],
    takeaway: "Measure before you modify. Find the first node where reality stops matching your schematic, then make one controlled correction and verify it."
  }
];

export function getLearningArticle(slug: string) {
  return learningArticles.find(article => article.slug === slug);
}
