export interface Donut {
  slug: string;
  name: string;
  description: string;
  file?: string;
  route?: string;
  category: string;
  tags: string[];
  price: string;
  color: string;
}

export interface Category {
  name: string;
  emoji: string;
  color: string;
  donuts: Donut[];
}

const allDonuts: Donut[] = [
  // Glazed Originals
  {
    slug: "bubble-clock",
    name: "Bubble Clock",
    description: "Time flows in fizzy bubbles",
    file: "bubble-clock.html",
    category: "Glazed Originals",
    tags: ["Canvas", "Animation"],
    price: "$4.50",
    color: "#FF6B9D",
  },
  {
    slug: "blur-clock",
    name: "Blur Clock",
    description: "Time melts into soft focus",
    file: "blur-clock.html",
    category: "Glazed Originals",
    tags: ["CSS", "Animation"],
    price: "$3.75",
    color: "#FF6B9D",
  },
  {
    slug: "starfall",
    name: "Starfall",
    description: "A shower of falling stars",
    file: "starfall.html",
    category: "Glazed Originals",
    tags: ["Canvas", "Particles"],
    price: "$4.25",
    color: "#FF6B9D",
  },
  // Sprinkle Explosions
  {
    slug: "fireworks-drone",
    name: "Fireworks Drone",
    description: "Aerial pyrotechnics display",
    file: "fireworks-drone.html",
    category: "Sprinkle Explosions",
    tags: ["Canvas", "Particles"],
    price: "$5.50",
    color: "#FFD93D",
  },
  {
    slug: "fluid-motion",
    name: "Fluid Motion",
    description: "Liquid dynamics simulation",
    file: "fluid-motion.html",
    category: "Sprinkle Explosions",
    tags: ["WebGL", "Physics"],
    price: "$5.75",
    color: "#FFD93D",
  },
  {
    slug: "antigravity",
    name: "Antigravity",
    description: "Objects defy gravity on click",
    file: "antigravity.html",
    category: "Sprinkle Explosions",
    tags: ["Canvas", "Physics"],
    price: "$5.25",
    color: "#FFD93D",
  },
  {
    slug: "antigravity-trail",
    name: "Antigravity Trail",
    description: "Trails that float upward",
    file: "antigravity-trail.html",
    category: "Sprinkle Explosions",
    tags: ["Canvas", "Physics"],
    price: "$5.00",
    color: "#FFD93D",
  },
  // Cream Filled
  {
    slug: "terrain-3d",
    name: "Terrain 3D",
    description: "Procedural 3D landscape",
    file: "terrain-3d.html",
    category: "Cream Filled",
    tags: ["WebGL", "3D"],
    price: "$6.50",
    color: "#6BCB77",
  },
  {
    slug: "image-to-3d",
    name: "Image to 3D",
    description: "Photos become 3D objects",
    file: "image-to-3d.html",
    category: "Cream Filled",
    tags: ["WebGL", "3D"],
    price: "$6.75",
    color: "#6BCB77",
  },
  {
    slug: "data-display",
    name: "Data Display",
    description: "Beautiful data visualization",
    file: "data-display.html",
    category: "Cream Filled",
    tags: ["Canvas", "Data"],
    price: "$6.25",
    color: "#6BCB77",
  },
  {
    slug: "contour-lines",
    name: "Contour Lines",
    description: "Topographic reveal, altitude by altitude",
    file: "contour-lines.html",
    category: "Cream Filled",
    tags: ["Canvas", "Animation"],
    price: "$6.00",
    color: "#6BCB77",
  },
  // Chef's Special
  {
    slug: "night-dragon-lizard",
    name: "Night Dragon Lizard",
    description: "Mystical dragon grimoire",
    file: "night-dragon-lizard-pretext.html",
    category: "Chef's Special",
    tags: ["Canvas", "Interactive"],
    price: "$7.50",
    color: "#FF8C42",
  },
  {
    slug: "golf-swing",
    name: "Golf Swing",
    description: "Physics-based golf motion",
    file: "golf-swing.html",
    category: "Chef's Special",
    tags: ["Canvas", "Physics"],
    price: "$7.25",
    color: "#FF8C42",
  },
  {
    slug: "gravity-text",
    name: "Gravity Text",
    description: "Letters fall with gravity",
    file: "gravity-text.html",
    category: "Chef's Special",
    tags: ["Canvas", "Physics"],
    price: "$7.00",
    color: "#FF8C42",
  },
  {
    slug: "hand-shake",
    name: "Hand Shake",
    description: "Wave at your camera, watch donuts dance",
    file: "hand-shake.html",
    category: "Chef's Special",
    tags: ["Camera", "AI"],
    price: "$8.00",
    color: "#FF8C42",
  },
  {
    slug: "web-shell",
    name: "Web Shell",
    description: "A sandboxed browser terminal",
    route: "/shell",
    category: "Chef's Special",
    tags: ["Terminal", "Interactive"],
    price: "$8.25",
    color: "#6BCB77",
  },
  {
    slug: "audio-visualizer",
    name: "Audio Visualizer",
    description: "Mic input becomes living art",
    route: "/visualizer",
    category: "Chef's Special",
    tags: ["Audio", "Canvas"],
    price: "$8.50",
    color: "#00ccff",
  },
  {
    slug: "ascii-oven",
    name: "ASCII Oven",
    description: "Bake photos into terminal art",
    route: "/ascii",
    category: "Chef's Special",
    tags: ["Image", "Terminal"],
    price: "$8.75",
    color: "#6BCB77",
  },
  {
    slug: "weather-atelier",
    name: "Weather Atelier",
    description: "Landmarks painted in live weather, by three AIs",
    route: "/weather",
    category: "Chef's Special",
    tags: ["Image", "AI"],
    price: "$9.00",
    color: "#00ccff",
  },
  {
    slug: "donut-math",
    name: "Donut Math",
    description: "Multiplication magic, one donut at a time",
    route: "/math",
    category: "Chef's Special",
    tags: ["Math", "Kids"],
    price: "$7.75",
    color: "#FFD93D",
  },
  {
    slug: "data-pipeline",
    name: "Data Pipeline",
    description: "Donut data flowing through five stages",
    route: "/pipeline",
    category: "Chef's Special",
    tags: ["Data", "Diagram"],
    price: "$8.00",
    color: "#00ccff",
  },
  {
    slug: "phone-lab",
    name: "Phone Size Lab",
    description: "Compare phone sizes in real 3D",
    route: "/phones",
    category: "Chef's Special",
    tags: ["3D", "Tool"],
    price: "$8.50",
    color: "#00ccff",
  },
  {
    slug: "warming-sea",
    name: "Warming Sea",
    description: "Jeju's sea, three years of change",
    route: "/sea",
    category: "Chef's Special",
    tags: ["Data", "Ocean"],
    price: "$8.00",
    color: "#2fae9d",
  },
  {
    slug: "pension-paradox",
    name: "Pension Paradox",
    description: "1천만원 내고 1억 받은 사람들",
    route: "/pension",
    category: "Chef's Special",
    tags: ["Data", "Infographic"],
    price: "$7.50",
    color: "#4D96FF",
  },
  {
    slug: "ai-lab",
    name: "AI Lab",
    description: "Workers AI 무료 실험실 — 텍스트·이미지",
    route: "/ai-lab",
    category: "Chef's Special",
    tags: ["AI", "Playground"],
    price: "$0.00",
    color: "#9775FA",
  },
];

export const categories: Category[] = [
  {
    name: "Glazed Originals",
    emoji: "🍩",
    color: "#FF6B9D",
    donuts: allDonuts.filter((d) => d.category === "Glazed Originals"),
  },
  {
    name: "Sprinkle Explosions",
    emoji: "🎆",
    color: "#FFD93D",
    donuts: allDonuts.filter((d) => d.category === "Sprinkle Explosions"),
  },
  {
    name: "Cream Filled",
    emoji: "🧁",
    color: "#6BCB77",
    donuts: allDonuts.filter((d) => d.category === "Cream Filled"),
  },
  {
    name: "Chef's Special",
    emoji: "👨‍🍳",
    color: "#FF8C42",
    donuts: allDonuts.filter((d) => d.category === "Chef's Special"),
  },
];

export function getDonutBySlug(slug: string): Donut | undefined {
  return allDonuts.find((d) => d.slug === slug);
}

export function getAllSlugs(): string[] {
  return allDonuts.map((d) => d.slug);
}
