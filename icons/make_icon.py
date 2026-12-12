# 아이콘 만들기: 검은 바탕 + 초록·빨강 캔들 + 파란 NQ 동그라미
from PIL import Image, ImageDraw, ImageFont
def make(size, pad):
    s = size; im = Image.new('RGBA', (s, s), (0, 0, 0, 255)); d = ImageDraw.Draw(im)
    u = (s - 2 * pad) / 100.0
    X = lambda v: pad + v * u
    # 캔들 4개 (오르내림)
    cs = [(18, 52, 70, 46, 74, (202, 63, 100)), (36, 40, 62, 34, 66, (37, 167, 80)), (54, 46, 58, 40, 64, (202, 63, 100)), (72, 22, 50, 16, 56, (37, 167, 80))]
    for x, top, bot, hi, lo, c in cs:
        d.line([X(x + 5), X(hi), X(x + 5), X(lo)], fill=c, width=max(2, int(2.2 * u)))
        d.rectangle([X(x), X(top), X(x + 10), X(bot)], fill=c)
    # 파란 원 + NQ 글자(나스닥 선물)
    d.ellipse([X(4), X(66), X(40), X(102)], fill=(11, 108, 255))
    f = ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf', max(8, int(15 * u)))
    d.text((X(22), X(84)), 'NQ', font=f, fill=(255, 255, 255), anchor='mm')
    return im
import os
here = os.path.dirname(os.path.abspath(__file__))
make(192, 14).save(os.path.join(here, 'icon-192.png'))
make(512, 36).save(os.path.join(here, 'icon-512.png'))
make(512, 92).save(os.path.join(here, 'icon-maskable-512.png'))
print('ok')
