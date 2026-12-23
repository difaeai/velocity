import { describe, expect, it } from "vitest";

import { reelFares, reelProblems } from "../reelScripts";

/** The three scripts the reel machine was first tried on, 23 Dec 2026: each made a finished video. */
const [chat, guess, hisaab] = [
  {
    "who": "customer",
    "show": "chat",
    "name": "Boss ka Message",
    "caption": "\"Sir, raaste mein hun.\" 😅\nTumhara sab se purana bahana kaunsa hai? Comment karo.\n\n#VelocityRides #Islamabad #Rawalpindi #OfficeLife",
    "cta": [
      "Apna bahana comment karo",
      "Sab se acha bahana pin hoga"
    ],
    "lines": [
      {
        "v": "N",
        "w": [
          [
            "باس کا وہ میسج",
            "Boss ka woh message"
          ],
          [
            "جو صبح نو بجے آتا ہے۔",
            "subah 9 baje"
          ]
        ]
      },
      {
        "v": "O",
        "w": [
          [
            "کہاں ہو؟",
            "Kahan ho?"
          ]
        ]
      },
      {
        "v": "B",
        "w": [
          [
            "سر، بس راستے میں ہوں۔",
            "Sir raaste mein hun"
          ]
        ]
      },
      {
        "v": "O",
        "w": [
          [
            "کل بھی راستے میں تھے۔ راستہ ختم نہیں ہوتا؟",
            "Kal bhi raaste mein thay"
          ]
        ]
      },
      {
        "v": "B",
        "w": [
          [
            "سر، آج روز والی رائیڈ سیو کر لی ہے۔",
            "Sir roz wali ride save kar li"
          ]
        ]
      },
      {
        "v": "O",
        "w": [
          [
            "یہ تم وقت پر کیسے؟ طبیعت ٹھیک ہے؟",
            "Tum waqt par kaise?"
          ]
        ]
      },
      {
        "v": "N",
        "w": [
          [
            "تمہارا سب سے پرانا بہانہ کون سا ہے؟ کمنٹ کرو۔",
            "Comment karo"
          ]
        ]
      }
    ],
    "chat": {
      "name": "Boss (mat uthana)",
      "emoji": "😠",
      "intro": [
        "Subah 9 baje",
        "Boss ka message"
      ],
      "sticker": "Boss shock mein 😂",
      "msgs": [
        {
          "me": false,
          "text": "Kahan ho?",
          "time": "9:04"
        },
        {
          "me": true,
          "text": "Sir, bas raaste mein hun 🙏",
          "time": "9:05"
        },
        {
          "me": false,
          "text": "Kal bhi raaste mein thay. Raasta khatam nahi hota? 🤨",
          "time": "9:06"
        },
        {
          "me": true,
          "text": "Sir, aaj roz wali ride save kar li hai ✅",
          "time": "9:07"
        },
        {
          "me": false,
          "gap": "AGLE DIN, 8:55",
          "text": "Yeh tum waqt par kaise? Tabiyat theek hai? 😳",
          "time": "8:55"
        }
      ]
    }
  },
  {
    "who": "customer",
    "show": "guess",
    "name": "G-11 se Blue Area",
    "caption": "Akelay Rs 800. 4 log hon to har ek ka kitna? 🤔\nA, B ya C comment karo. Sahi jawab raat ko pin hoga.\n\n#VelocityRides #Islamabad #GuessKaro",
    "cta": [
      "A, B ya C? Comment karo",
      "Jawab raat ko pin hoga"
    ],
    "title": [
      "Kiraya Guess Karo",
      "G-11 se Blue Area"
    ],
    "guess": {
      "route": "G-11 Markaz > Blue Area",
      "base": 800,
      "choices": [
        "320",
        "280",
        "240"
      ]
    },
    "lines": [
      {
        "v": "N",
        "w": [
          [
            "جی الیون سے،",
            "G-11 se"
          ],
          [
            "بلیو ایریا۔",
            "!Blue Area"
          ]
        ]
      },
      {
        "v": "N",
        "w": [
          [
            "اکیلے،",
            "Akelay"
          ],
          [
            "آٹھ سو۔",
            "~Rs 800"
          ]
        ]
      },
      {
        "v": "N",
        "w": [
          [
            "دو لوگ،",
            "2 log"
          ],
          [
            "چار سو چالیس۔",
            "!Rs 440"
          ]
        ]
      },
      {
        "v": "N",
        "w": [
          [
            "تین لوگ،",
            "3 log"
          ],
          [
            "تین سو ساٹھ۔",
            "!Rs 360"
          ]
        ]
      },
      {
        "v": "N",
        "w": [
          [
            "تو چار لوگ؟",
            "To 4 log?"
          ],
          [
            "کتنا ہو گا؟",
            "!Kitna hoga?"
          ]
        ]
      },
      {
        "v": "N",
        "w": [
          [
            "تین۔",
            "3"
          ],
          [
            "دو۔",
            "2"
          ],
          [
            "ایک۔",
            "1"
          ]
        ]
      },
      {
        "v": "N",
        "w": [
          [
            "جواب کمنٹ میں لکھو۔ صحیح جواب رات کو پن ہو گا۔",
            "Comment karo"
          ]
        ]
      }
    ]
  },
  {
    "who": "driver",
    "show": "hisaab",
    "name": "Khali Seat ka Hisaab",
    "caption": "3 seatein roz khali? 🚗\nUstaad, aap ki gaari mein aaj kitni seatein khali rahin? Comment karein.\n\n#VelocityRides #Rawalpindi #DriverLife",
    "cta": [
      "Kitni seat khali rahi?",
      "Number comment karein"
    ],
    "title": [
      "Khali seat ka hisaab",
      "Ustaad, zara dekho"
    ],
    "hisaab": [
      {
        "text": "1 seat bhari",
        "line": 1,
        "at": 0.1,
        "color": "blue"
      },
      {
        "text": "3 seat khali",
        "line": 1,
        "at": 0.6,
        "color": "red"
      },
      {
        "text": "450 x 3",
        "line": 2,
        "at": 0.2,
        "color": "blue"
      },
      {
        "text": "= 1350",
        "line": 3,
        "at": 0.3,
        "color": "red",
        "big": true,
        "circle": true
      },
      {
        "text": "Seedha jeb mein",
        "line": 4,
        "at": 0.3,
        "color": "green"
      }
    ],
    "lines": [
      {
        "v": "A",
        "w": [
          [
            "استاد،",
            "Ustaad,"
          ],
          [
            "پیچھے کون بیٹھا ہے؟",
            "peeche !kaun hai?"
          ]
        ]
      },
      {
        "v": "A",
        "w": [
          [
            "ایک سواری،",
            "1 sawari,"
          ],
          [
            "اور تین سیٹیں خالی۔",
            "~3 seat khali"
          ]
        ]
      },
      {
        "v": "A",
        "w": [
          [
            "اسی راستے کے تین لوگ بٹھاؤ،",
            "Isi raaste ke 3 log"
          ],
          [
            "ساڑھے چار سو ہر ایک۔",
            "!Rs 450 har ek"
          ]
        ]
      },
      {
        "v": "A",
        "w": [
          [
            "کل",
            "Kul"
          ],
          [
            "تیرہ سو پچاس۔",
            "!Rs 1350"
          ]
        ]
      },
      {
        "v": "A",
        "w": [
          [
            "اور کمیشن؟",
            "Aur commission?"
          ],
          [
            "زیرو۔",
            "!Zero"
          ]
        ]
      },
      {
        "v": "A",
        "w": [
          [
            "آج کتنی سیٹیں خالی رہیں؟ کمنٹ کرو۔",
            "Comment karo"
          ]
        ]
      }
    ]
  }
];

const broken = (reel: unknown, edit: (r: any) => void) => {
  const copy = structuredClone(reel);
  edit(copy);
  return copy;
};

describe("reelProblems", () => {
  it("passes scripts the machine has really made", () => {
    expect(reelProblems(chat, "chat")).toEqual([]);
    expect(reelProblems(guess, "guess")).toEqual([]);
    expect(reelProblems(hisaab, "hisaab")).toEqual([]);
  });

  it("never lets a customer reel show what a driver earns", () => {
    expect(reelProblems(broken(chat, (r) => (r.caption += " Driver ko Rs 1400 mile.")), "chat")).not.toEqual([]);
    expect(reelProblems(broken(chat, (r) => (r.chat.msgs[0].text = "Driver ki kamai dekho")), "chat")).not.toEqual([]);
    expect(reelProblems(broken(chat, (r) => (r.lines[0].w[0][0] = "ڈرائیور کی کمائی")), "chat")).not.toEqual([]);
  });

  it("keeps the arithmetic honest", () => {
    expect(reelFares(1000)).toEqual([1000, 550, 450, 350]);
    expect(reelProblems(broken(hisaab, (r) => (r.hisaab[3].text = "= 1400")), "hisaab")).toEqual(["hisaab 3: the sum is 1350"]);
    expect(reelProblems(broken(guess, (r) => (r.guess.choices = ["300", "310", "330"])), "guess")).not.toEqual([]);
  });

  it("refuses what the machine cannot read aloud or place", () => {
    expect(reelProblems(broken(chat, (r) => (r.lines[1].w[0][0] = "Rs 350")), "chat")).not.toEqual([]);
    expect(reelProblems(broken(chat, (r) => r.chat.msgs.pop()), "chat")).not.toEqual([]);
    expect(reelProblems(broken(chat, (r) => (r.name = "../x")), "chat")).not.toEqual([]);
    expect(reelProblems(guess, "chat")).not.toEqual([]);
    expect(reelProblems(null, "chat")).not.toEqual([]);
  });
});
