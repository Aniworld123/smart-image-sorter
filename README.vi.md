# 📷 Smart Image Sorter

**Phân loại ảnh trong bất kỳ thư mục nào theo *người*, *khung cảnh / khu vực* hoặc *nội dung* — nhanh gọn, chạy trên máy, riêng tư.**
AI tích hợp ngay trên thiết bị (TensorFlow.js COCO-SSD, miễn phí, không cần key) **hoặc** kết nối **API AI riêng của bạn** (OpenAI, Gemini, Groq, OpenRouter, Anthropic, Ollama, mọi endpoint tương thích OpenAI) để phân loại chính xác theo danh mục tuỳ chỉnh.

**Sort the photos in any folder by people, scenes or content — fast, local, private.** English guide: [README.md](README.md)

![Node](https://img.shields.io/badge/Node.js-%E2%89%A518-F97316?logo=node.js&logoColor=white) ![Dependencies](https://img.shields.io/badge/s%E1%BB%B1-ph%E1%BB%A5c-thu%E1%BB%99c-0-F97316) ![UI](https://img.shields.io/badge/giao-di%E1%BB%87n-cam%20%2F%20tr%E1%BA%AFng-F97316) ![Languages](https://img.shields.io/badge/ng%C3%B4n-ng%E1%BB%AF-Anh%20%2F%20Vi%E1%BB%87t-F97316) ![License](https://img.shields.io/badge/license-MIT-F97316)

---

## ✨ Vì sao cần công cụ này?

Hầu hết chúng ta đều có thư mục chứa hàng nghìn ảnh lẫn lộn: ảnh gia đình, phong cảnh, đồ ăn, ảnh chụp màn hình, tài liệu… Muốn lọc ra "ảnh có người" hay "ảnh đi chơi" bằng tay thì mất hàng giờ.

**Smart Image Sorter** làm phần việc nhàm chán đó:

1. **Quét** một thư mục (có thể gồm cả thư mục con).
2. **Phân loại** từng ảnh — *Có người* vs *Khung cảnh*, danh mục chi tiết 9 nhóm, hoặc **danh mục của chính bạn**.
3. **Sắp xếp** file vào thư mục con `<Danh mục>/` bằng cách **sao chép** (an toàn) hoặc **di chuyển**, kèm thư mục tháng `YYYY-MM` nếu muốn, có bước xem lại trước khi đụng vào ổ đĩa, **hoàn tác**, và báo cáo CSV.

| AI tích hợp (miễn phí)                      | API AI của bạn                                          |
| ------------------------------------------- | ------------------------------------------------------- |
| Chạy **trong trình duyệt** (TensorFlow.js)  | Chạy trên **nhà cung cấp của bạn** (OpenAI, Gemini, Groq…) |
| Không cần tài khoản, không cần key, chạy offline* | Cần API key (hoặc Ollama cục bộ)                   |
| Phù hợp *Người vs Khung cảnh* / Chi tiết    | **Bất kỳ danh mục tuỳ chỉnh**, hiểu ngữ cảnh            |
| ~0,2–1 giây/ảnh trên máy laptop              | ~1–3 giây/ảnh, chạy song song                           |
| Dữ liệu không rời khỏi máy                  | Ảnh được gửi tới nhà cung cấp bạn chọn                  |

\* Mô hình phát hiện (~18 MB) chỉ tải **một lần** ở lần chạy đầu, sau đó cache trong `public/models/`.

---

## 🚀 Bắt đầu nhanh (60 giây)

**Yêu cầu:** [Node.js 18+](https://nodejs.org) — chỉ vậy thôi, **không** cần `npm install`, không database, không build.

```bash
git clone https://github.com/Aniworld123/smart-image-sorter.git
cd smart-image-sorter
node server.js            # hoặc: npm start   •   Windows: nháy đúp start.bat
```

Ứng dụng mở tại **http://localhost:3000**. Nhấn **“Thử với thư mục ảnh mẫu có sẵn”** để xem công cụ hoạt động trên 7 ảnh mẫu, rồi trỏ tới thư mục của bạn.

> Lần đầu chạy sẽ tải mô hình AI tích hợp (~18 MB). Nếu chỉ định dùng API AI riêng: `SKIP_MODEL_DOWNLOAD=1 node server.js`.

---

## 🧭 Hướng dẫn theo từng bước

### Bước 1 · Thư mục nguồn
- Dán đường dẫn (`C:\Users\ten\Pictures`, `~/Pictures`, `/home/ten/photos`) hoặc nhấn **biểu tượng thư mục** để duyệt.
- **Bao gồm thư mục con** — quét đệ quy (bỏ qua thư mục ẩn, `node_modules`, `_sorted`).
- Hỗ trợ: `.jpg .jpeg .png .gif .webp .bmp .avif .svg .heic .heif .jfif` (HEIC vẫn phân loại được bằng chế độ API dù trình duyệt không xem trước được).
- Tối đa 5 000 ảnh mỗi lần quét.

### Bước 2 · Phân loại
**Engine**

- **AI tích hợp · miễn phí** — phát hiện đối tượng COCO-SSD (80 lớp, gồm *người*) + heuristic màu sắc/khung cảnh + heuristic ảnh chụp màn hình, chạy trên GPU/CPU trong trình duyệt. Dòng trạng thái hiển thị tải / nạp / sẵn sàng.
- **API AI của bạn** — chọn nhà cung cấp, dán key, nhấn **Kiểm tra**. Mỗi ảnh (co ≤1024 px, JPEG) được gửi tới mô hình thị giác cùng danh sách danh mục; mô hình trả lời JSON nghiêm ngặt.

**Danh mục**

| Mẫu | Các danh mục |
| --- | --- |
| **Người vs. Khung cảnh** (mặc định) | `Có người`, `Khung cảnh` |
| **Chi tiết** | `Có người`, `Thiên nhiên`, `Đô thị`, `Trong nhà`, `Đồ ăn`, `Động vật`, `Phương tiện`, `Ảnh chụp màn hình`, `Khác` |
| **Tuỳ chỉnh** | gõ bất kỳ, vd. `Gia đình, Du lịch, Đồ ăn, Tài liệu, Khác` |

- Bớt danh mục bằng dấu **×** trên chip, thêm bằng ô nhập bên dưới (dùng được cho cả mẫu có sẵn).
- Tên danh mục chính là **tên thư mục**, theo đúng ngôn ngữ bạn gõ (có dấu tiếng Việt OK).
- **Hướng dẫn thêm** (chế độ API) — vd. *“Ảnh trẻ em → Gia đình”*, *“Cận cảnh món ăn → Đồ ăn”*, *“Ảnh phố về đêm → Đô thị”*.
- **Bỏ qua ảnh đã có danh mục** — lần chạy lại chỉ xử lý ảnh mới.
- **Dừng** bất cứ lúc nào; kết quả đã có được giữ lại.

### Bước 3 · Xem lại & sắp xếp
- Lưới ảnh hiển thị nhãn màu (danh mục + độ tin cậy %). **Độ tin cậy thấp (<50 %)** có nhãn nét đứt — nên kiểm tra nhanh.
- Nhấn vào ảnh để mở **trình xem**: gán danh mục bằng menu thả xuống hoặc phím **1–9** (**0** xoá gán), chuyển ảnh bằng **← →**, phân loại lại một ảnh bằng AI.
- Chip lọc (`Tất cả`, từng danh mục, `Chưa phân loại`); sắp xếp theo tên / ngày / danh mục.
- Tích chọn nhiều ảnh → gán hàng loạt.
- **Thư mục đích** (mặc định `<nguồn>/_sorted`), **Sao chép (an toàn)** hoặc **Di chuyển file**, tuỳ chọn **thư mục con theo tháng**, tuỳ chọn gộp ảnh chưa phân loại.
- **Sắp xếp ngay** → hộp xác nhận hiển thị chính xác cây thư mục → xong. Có bản tóm tắt, **Mở thư mục đích**, **Hoàn tác**, và **Xuất CSV** (`name, folder, category, confidence, source, date, path`).

Ví dụ kết quả:

```
Pictures/_sorted/
├─ Có người/2024-07/IMG_1234.jpg
├─ Thiên nhiên/2024-07/IMG_1235.jpg
├─ Đồ ăn/2024-08/IMG_1301.jpg
└─ Ảnh chụp màn hình/2024-08/Screenshot_20240812.png
```

Trùng tên không bao giờ ghi đè: `IMG_1234.jpg` thứ hai thành `IMG_1234 (1).jpg`. Mỗi lần chạy ghi nhật ký vào `<đích>/.sort-logs/`; **Hoàn tác** đảo ngược lượt gần nhất (trả file về chỗ cũ, hoặc xoá các bản sao).

---

## 🔌 Kết nối API AI riêng

Mọi nhà cung cấp có endpoint **`chat/completions` tương thích OpenAI** đều dùng được, ngoài ra hỗ trợ native **Anthropic**. Đã cài sẵn các mẫu:

| Nhà cung cấp | Base URL (mặc định) | Mô hình thị giác ví dụ | Lấy key |
| --- | --- | --- | --- |
| **OpenAI** | `https://api.openai.com/v1` | `gpt-4o-mini` | platform.openai.com/api-keys |
| **Google Gemini** | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-flash` | aistudio.google.com/apikey |
| **Groq** (rất nhanh) | `https://api.groq.com/openai/v1` | `meta-llama/llama-4-scout-17b-16e-instruct` | console.groq.com/keys |
| **OpenRouter** (300+ mô hình) | `https://openrouter.ai/api/v1` | `google/gemini-2.5-flash` | openrouter.ai/keys |
| **Anthropic** | `https://api.anthropic.com/v1` | `claude-3-5-haiku-latest` | console.anthropic.com |
| **Ollama** (cục bộ, không cần key) | `http://localhost:11434/v1` | `qwen2.5vl`, `llava`, `llama3.2-vision` | — |
| **Tuỳ chỉnh** | bất kỳ URL tương thích OpenAI | vd. `gpt-4o-mini` trên Azure/Together/DeepInfra/LM Studio/LocalAI… | — |

Tên mô hình thay đổi theo thời gian — ô mô hình là text tự do, chỉ cần gõ mô hình **thị giác** nhà cung cấp đang có.

**Mẹo**
- **Tốc độ:** đặt *Số yêu cầu song song* 3–5 (mặc định 3). Groq và Gemini Flash nhanh và rẻ nhất khi sắp xếp số lượng lớn.
- **Chi phí:** mỗi ảnh được co ≤1024 px JPEG (~100–200 KB → khoảng 250–1 000 token tuỳ nhà cung cấp). Phân loại 1 000 ảnh bằng `gpt-4o-mini` hoặc `gemini-flash` thường chỉ từ vài nghìn đến vài chục nghìn đồng; Ollama miễn phí.
- **Riêng tư:** key chỉ được máy chủ cục bộ dùng để gọi **nhà cung cấp của bạn**, không lưu lên đĩa; chỉ nằm trong `localStorage` của trình duyệt **khi bạn tích** “Ghi nhớ key”.
- **Cục bộ & offline:** `ollama pull qwen2.5vl` → chọn *Ollama (local)* → không key, không cloud.

---

## ⌨️ Phím tắt & quy trình xem lại

| Phím | Tác dụng (khi đang mở trình xem) |
| --- | --- |
| `←` / `→` | ảnh trước / sau |
| `1`–`9` | gán danh mục thứ n |
| `0` | xoá gán |
| `Esc` | đóng |

Quy trình gợi ý cho thư mục lớn: chạy AI tích hợp trước (miễn phí), rồi chuyển sang *Chưa phân loại* hoặc ảnh độ tin cậy thấp và chỉ dùng API cho những ảnh cần thiết.

---

## 🔒 Riêng tư & bảo mật

- Mọi thứ chạy **trên máy bạn**: một máy chủ Node.js nhỏ (không dependency) + giao diện trình duyệt. Không telemetry, không tài khoản.
- Máy chủ chỉ đọc/ghi những thư mục **bạn đã quét hoặc chọn làm đích**, mặc định gắn với `127.0.0.1`.
- Chế độ **Di chuyển** hoàn tác được qua nhật ký; chế độ **Sao chép** không đụng vào thư mục nguồn.
- Nếu chia sẻ trong LAN (`HOST=0.0.0.0`), mọi người trong mạng đó đều dùng được giao diện — hãy cân nhắc.

---

## ⚙️ Cấu hình

| Biến / cờ | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `PORT` | `3000` | Cổng HTTP |
| `HOST` | `127.0.0.1` | Địa chỉ gắn (`0.0.0.0` để chia sẻ LAN) |
| `NO_OPEN=1` / `--no-open` | – | Không tự mở trình duyệt |
| `SKIP_MODEL_DOWNLOAD=1` / `--no-models` | – | Không tải mô hình tích hợp (chỉ dùng API) |

---

## 📁 Cấu trúc dự án

```
smart-image-sorter/
├─ server.js            # máy chủ Node.js không dependency: quét, phát ảnh, proxy AI, sắp xếp/hoàn tác
├─ public/
│  ├─ index.html        # giao diện (cam / trắng, Anh / Việt)
│  ├─ style.css
│  ├─ i18n.js           # bản dịch EN / VI
│  ├─ app.js            # engine phân loại, lưới xem lại, trình xem, luồng sắp xếp
│  ├─ vendor/           # TensorFlow.js + COCO-SSD (đóng gói sẵn, không cần CDN)
│  └─ models/           # trọng số mô hình (tự tải lần đầu, đã git-ignore)
├─ samples/             # 7 ảnh mẫu tạo bằng AI để demo nhanh
├─ start.bat / start.sh # khởi chạy một chạm
└─ README.md · README.vi.md · LICENSE
```

---

## ❓ Xử lý sự cố

**“Không tìm thấy thư mục”** — dùng đường dẫn tuyệt đối. Windows dán `C:\Users\ten\Pictures`; macOS/Linux `~/Pictures`. Ổ đĩa mạng cần gắn trước.

**AI tích hợp cứ “đang tải…” / báo lỗi** — mô hình tải từ `storage.googleapis.com`; kiểm tra mạng/firewall, xoá `public/models/coco-ssd` rồi chạy lại. Hoặc dùng API AI.

**Kiểm tra kết nối thất bại (401/403)** — sai key hoặc hết hạn mức. **404** — sai Base URL hoặc tên mô hình (phải là mô hình *thị giác*). **“Could not reach the provider”** — sai URL, VPN/proxy, hoặc Ollama chưa chạy (`ollama serve`).

**Một số ảnh hiện “Không xem trước được”** — trình duyệt không giải mã được định dạng (thường gặp với HEIC/HEIF trên Windows/Linux). Chế độ API vẫn phân loại được; AI tích hợp cần ảnh giải mã được.

**Phân loại chậm** — AI tích hợp dùng WebGL; đóng các tab nặng GPU khác hoặc giảm số ảnh mỗi lượt. Với API, tăng *Số yêu cầu song song*.

**Di chuyển nhầm file** — Bước 3 → **Hoàn tác** (lượt gần nhất). Nhật ký nằm ở `<đích>/.sort-logs/`.

---

## 🗺️ Lộ trình

- [ ] Phát hiện ảnh trùng / gần trùng
- [ ] Bộ lọc EXIF (máy ảnh, GPS, khoảng ngày)
- [ ] Chạy lại hàng loạt cho ảnh độ tin cậy thấp
- [ ] PWA / ứng dụng cài được

Chào đón đóng góp — mở issue hoặc pull request.

## Giấy phép

MIT © 2026 Aniworld123 — xem [LICENSE](LICENSE). Thư viện đi kèm: TensorFlow.js và COCO-SSD (Apache-2.0). Ảnh mẫu được tạo bằng AI chỉ để minh hoạ.
