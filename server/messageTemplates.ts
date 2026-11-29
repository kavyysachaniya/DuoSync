import type { Sql } from './db.js';

export const OCCASIONS = [
  'Date Night',
  'Dinner',
  'Casual Outing',
  'Coffee Date',
  'Wedding',
  'Party',
  'Vacation',
  'Work',
  'College',
  'Festive Occasion',
  'Special Event',
] as const;

type Collection = Record<string, string[]>; // key '*' = any occasion

// Collections are chosen by the sender's saved gender for tone only. They never affect authorization.
const FROM_HIM: Collection = {
  '*': [
    'Wear this one. Trust me on this.',
    'I picked this out for you. Tell me I was right 😄',
    'This one is you. Just saying.',
    'Found your outfit for today.',
    'You in this? Yes please.',
    'Saw this and thought of you straight away.',
    'Okay, hear me out: this one.',
    'Save this for when you want to turn heads 🤍',
  ],
  'Date Night': [
    'This would look amazing on you tonight.',
    'Wear this on our date. I will be staring, fair warning.',
    'Date night pick: this one. You are welcome.',
  ],
  Dinner: [
    'For dinner, wear this. I have a good feeling about it.',
    'This is the dinner outfit. Easy decision.',
    'Dinner tonight? This is the one I would pick for you.',
  ],
  'Casual Outing': [
    'Easy and effortless. Wear this for our outing.',
    'Keep it simple today: this one works.',
    'Comfy and good-looking. This is the pick.',
  ],
  'Coffee Date': [
    'Coffee date outfit sorted. This one.',
    'Cosy and cute for coffee. Go with this.',
    'Wear this and the coffee will taste better.',
  ],
  Wedding: [
    'For the wedding, this is the one. You will look incredible.',
    'Wedding pick: this. Everyone will be looking at you.',
    'This is wedding-ready. Go for it.',
  ],
  Party: [
    'Party mode: wear this.',
    'This is the party outfit. No second-guessing.',
    'You will own the room in this.',
  ],
  Vacation: [
    'Pack this for the trip. Perfect for the vibe.',
    'Vacation outfit locked in. This one.',
    'This will look great in the photos from the trip.',
  ],
  Work: [
    'Sharp and sorted for work. Wear this.',
    'This is the work outfit. Confident and clean.',
    'Meeting day? This one.',
  ],
  College: [
    'Easy college look. This one works.',
    'Comfortable for class and still looks good. Wear this.',
    'College day pick: this. Go get them.',
  ],
  'Festive Occasion': [
    'Festive pick for you: this one.',
    'This is perfect for the festival. Please wear it.',
    'Dress up in this for the celebration. You will shine.',
  ],
  'Special Event': [
    'For the special day, this is the one.',
    'This outfit deserves a special occasion. Wear it.',
    'Special event? This is my pick for you.',
  ],
};

const FROM_HER: Collection = {
  '*': [
    'I think this will look great on you 🤍',
    'Wear this. I picked it just for you.',
    'This one, no arguments 😌',
    'I have an idea for your outfit. Take a look!',
    'Okay, but this would look so good on you.',
    'I saw this and thought of you immediately.',
    'Trust me, this one is perfect.',
    'Pick this. You will thank me later.',
  ],
  'Date Night': [
    'Wear this tonight. I want you looking your best for our date.',
    'This would look perfect on you for date night.',
    'Date night outfit approved by me. Wear this 💫',
  ],
  Dinner: [
    'This would look perfect on you for dinner tonight.',
    'Dinner outfit idea: this one. Thoughts?',
    'Wear this for dinner. I think you will love it.',
  ],
  'Casual Outing': [
    'For our casual outing, go with this.',
    'Relaxed but stylish. This is the one.',
    'Easy outfit for the day: this one works.',
  ],
  'Coffee Date': [
    'Coffee date outfit: this one. Simple and so you.',
    'This is cosy and cute for our coffee date.',
    'Wear this for coffee. I am picking it.',
  ],
  Wedding: [
    'For the wedding, I think this is the one. You will look great.',
    'Wedding outfit idea: this. What do you think?',
    'Please wear this to the wedding. It is so you.',
  ],
  Party: [
    'Party outfit sorted. This one!',
    'You have to wear this to the party.',
    'This is a showstopper for the party 🎉',
  ],
  Vacation: [
    'Pack this for the trip. It is perfect for the vibe.',
    'Vacation outfit idea: this. Add it to the suitcase.',
    'This will look amazing in our holiday photos.',
  ],
  Work: [
    'This looks sharp for work. Wear it!',
    'Work outfit pick: confident and polished. This one.',
    'For the big day at work, I would go with this.',
  ],
  College: [
    'Easy college look: this one is comfy and cute.',
    'This is perfect for class. Wear it!',
    'College outfit idea for you: this one.',
  ],
  'Festive Occasion': [
    'For the festival, wear this. You will look wonderful.',
    'Festive look idea: this one. I love it on you.',
    'This is perfect for the celebration.',
  ],
  'Special Event': [
    'For the special event, I think this is the one.',
    'This outfit would be perfect for the occasion.',
    'Special event pick: this. You will stand out.',
  ],
};

const COLLECTIONS = { male: FROM_HIM, female: FROM_HER } as const;

export async function seedMessageTemplates(q: Sql): Promise<number> {
  let n = 0;
  for (const gender of ['male', 'female'] as const) {
    for (const [key, bodies] of Object.entries(COLLECTIONS[gender])) {
      const occasion = key === '*' ? null : key;
      for (const body of bodies) {
        await q`INSERT INTO notification_templates (kind, sender_gender, occasion, body)
                VALUES ('outfit_suggestion', ${gender}, ${occasion}, ${body})
                ON CONFLICT (kind, sender_gender, body) DO NOTHING`;
        n++;
      }
    }
  }
  return n;
}
