# RETRO 2048 🕹️

2048 สไตล์เกมตู้ 16-bit — HTML + CSS + Vanilla JS ล้วน ไม่ต้อง build

## ไฟล์

| ไฟล์ | หน้าที่ |
|---|---|
| `index.html` | โครงหน้าเกม |
| `style.css` | ธีม 16-bit, สีของแต่ละช่อง, Animation, CRT scanlines, Layout แบบ responsive |
| `app.js` | ตัวเกม, เสียงเอฟเฟกต์และเพลงพื้นหลัง (Web Audio API), การควบคุม (คีย์บอร์ด/ปัดจอ), localStorage, Supabase leaderboard |
| `supabase.sql` | SQL สร้างตาราง `leaderboard` + RLS |

## วิธีเล่น
- **Desktop:** ปุ่มลูกศร หรือ W A S D
- **Tablet / มือถือ:** ปัดหน้าจอ 4 ทิศทาง
- ปุ่ม `OPTIONS` ตั้งค่าเปิด/ปิดและความดังของเพลงพื้นหลังกับเสียงเอฟเฟกต์ และเปิด/ปิดเอฟเฟกต์ CRT scanline (จำค่าไว้ในเครื่อง) · ปุ่ม `SAVE` ส่งคะแนนระหว่างเล่น
- High score ส่วนตัวและเกมที่เล่นค้างไว้จะบันทึกลง localStorage อัตโนมัติ

## ตั้งค่า Global Leaderboard (ไม่บังคับ)
1. สร้างโปรเจกต์ที่ https://supabase.com
2. ไปที่ **SQL Editor** วางเนื้อหาของ `supabase.sql` แล้วกด **Run**
3. ไปที่ **Project Settings → API** คัดลอก **Project URL** และ **anon public key** (หรือ Publishable key)
4. ใส่ค่าทั้งสองใน `SUPABASE_URL` และ `SUPABASE_ANON_KEY` ที่ด้านบนสุดของ `app.js`

ถ้าเว้นค่าไว้ว่าง เกมจะทำงานแบบ Offline ตามปกติ (ไม่โหลด SDK และไม่มี error)

> หมายเหตุ: anon key เป็นค่าที่ตั้งใจให้เปิดเผยในเบราว์เซอร์อยู่แล้ว — **ห้ามใส่ service_role key**
> เนื่องจากใครก็ส่งคะแนนได้โดยไม่ต้องล็อกอิน คะแนนจึงอาจถูกปลอมได้ (ฐานข้อมูลตรวจชื่อ/ช่วงคะแนนให้แล้ว แต่ไม่สามารถยืนยันว่าเล่นจริง)

## อัปโหลดขึ้น GitHub Pages
```bash
git init && git add . && git commit -m "Retro 2048"
git branch -M main
git remote add origin https://github.com/<user>/<repo>.git
git push -u origin main
```
จากนั้นที่ GitHub: **Settings → Pages → Source: Deploy from a branch → `main` / `(root)`** → Save
