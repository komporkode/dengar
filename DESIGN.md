# DESIGN.md — Dengerin Visual Direction

Reading this as: Native desktop music player for Windows listeners, in a **Studio Obsidian Editorial** visual language, dial `ENERGY 2 / RHYTHM 3 / MOTION 1`.

## Brand Identity & Voice
- **Product Name:** Dengerin
- **Character:** Tenang, solid, editorial, dan fokus pada sampul album serta judul lagu. Bebas gimmick AI/SaaS (tidak ada klaim "Hi-Fi" atau label pseudo-terminal).
- **One Focal Point per Screen:** Hanya elemen pemutaran aktif (sampul album utama atau tombol Play utama) yang menarik perhatian utama; kontrol lain mengalah secara tenang.
- **One Deliberate Accent:** Crimson (`#E61E38` / `#CC1028`) dipakai eksklusif untuk tombol Play primer, indikator lagu aktif, dan fokus navigasi. Tidak dipakai sebagai glow berlebih atau bayangan berwarna.
- **Identity Motif:** Permukaan matte gelap bertingkat dengan batas 1px struktural tipis (`rgba(255,255,255,0.06)` - `0.08`) dan footer player yang menempel penuh (`docked`) seperti aplikasi desktop native.

## Color Tokens (Matte Surface System)
| Token | Hex | Peran |
| :--- | :--- | :--- |
| `--color-obsidian` | `#0E0F12` | Kanvas konten utama |
| `--color-surface` | `#14161B` | Titlebar, Sidebar, PlayerBar docked, Modal & Drawer utama |
| `--color-surface-elevated` | `#1C1F26` | Kartu interaktif, Search input, Hover row, Popover |
| `--color-surface-highlight` | `#252932` | Status aktif sidebar/row, fallback thumbnail, slider track |
| `--color-muted` | `#9094A0` | Teks metadata/durasi sekunder (terukur >= 4.8:1 di seluruh surface matte) |
| `--color-crimson-500` | `#E61E38` | Aksen primer |
| `--color-crimson-600` | `#CC1028` | Fill tombol aksi primer (kontras putih 5.72:1) |

- Dilarang keras memakai `text-zinc-500` atau `text-zinc-600` (gagal WCAG AA 4.5:1 di atas surface gelap).
- Dilarang menulis warna hex gelap ad-hoc di komponen `.svelte`.

## Typography
- **Font Stack:** `'Segoe UI Variable Text', 'Segoe UI Variable Display', 'Segoe UI', -apple-system, BlinkMacSystemFont, system-ui, sans-serif` (sepenuhnya offline-safe, native Windows, tanpa ketergantungan Google Fonts).
- **Numbers:** Gunakan `tabular-nums` (bukan `font-mono`) untuk durasi lagu, nomor urut, persentase, dan counter.
- **Scale Floor:** Hindari teks mikro `9px`/`10px`; gunakan minimal `text-[11px]` atau `text-xs` (`12px`) agar keterbacaan desktop nyaman.

## Radius, Borders & Elevation
- **Thumbnails, track rows, small buttons:** `rounded-md` (6px) atau `rounded-lg` (8px).
- **Cards, inputs, drawers, modals, featured strip:** `rounded-lg` (8px) atau `rounded-xl` (12px).
- **Circular (`rounded-full`):** Hanya tombol transport Play/Pause/Shuffle dan potret artis. Dilarang `rounded-3xl`.
- **Glassmorphism Cap:** Maksimal 2 elemen di seluruh aplikasi (`NowPlayingModal` immersive backdrop & `CommandPalette` overlay dim). Semua surface lain harus solid matte.
- **No Slop Glow:** Nol `shadow-crimson*`, nol `shadow-[0_0_...]`, nol `drop-shadow-[0_0_...]`, nol `bg-gradient-to-*` pada tombol/logo/progress bar, nol dot status dekoratif.

## Page Rhythm (RHYTHM 3)
Setiap halaman membedakan strukturnya sesuai konteks musik:
1. **Home / Explore:** Featured Editorial Strip ringkas + grid tile kompak (`Sering Kamu Putar`) + rak album tanpa border luar (`Rekomendasi Untuk Kamu`) + daftar lagu.
2. **For You:** Personal Mix Strip berbasis sapaan waktu + rak album tanpa border + kartu mix harian.
3. **Favorites & History:** Header koleksi kompak (cover kiri, judul + ringkasan angka + aksi sebaris) diikuti tabel lagu.
4. **Playlist:** Header album klasik kiri-kanan dengan grid sampul 2x2 / tunggal dan toolbar kelola daftar.
5. **Offline Library:** Header perpustakaan ringkas berfokus kapasitas lokal dan kontrol putar cepat.
6. **Artist View:** Potret artis bundar + nama besar + kontrol putar + rak rilisan tanpa border + daftar lagu populer.
7. **PlayerBar:** Bar pemutar `docked` selebar penuh di bagian bawah jendela (`h-[84px]`), menyatu dengan titlebar & sidebar.
