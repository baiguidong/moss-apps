const whisperSources = [
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/',
  'https://hf-mirror.com/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/',
]
const qwenSource = 'https://registry.ollama.ai/v2/library/qwen3-vl/blobs/sha256:'

const qwen = (size, weights, projector) => ({
  id: `qwen3-vl-${size}-instruct`,
  family: 'vision',
  name: `Qwen3-VL ${size.toUpperCase()} Instruct`,
  files: [
    ['model.gguf', ...weights],
    ['mmproj.gguf', ...projector],
  ].map(([name, bytes, sha256]) => ({ name, bytes, sha256, url: qwenSource + sha256 })),
})

const whisper = (id, name, bytes, sha256) => ({
  id: 'whisper-' + id,
  family: 'speech',
  name: 'Whisper ' + name,
  files: [{ name: `ggml-${id}.bin`, bytes, sha256, url: `${whisperSources[0]}ggml-${id}.bin`, urls: whisperSources.map(source => `${source}ggml-${id}.bin`) }],
})

export const models = [
  qwen('2b',
    [1108016576, 'bd2179e37645d5435e0214e5399e5997408a7e9685ba527cbb60726e6a32fd99'],
    [822540352, '4dc7bc5863d7fc3ad784acf677f72f009ab5fd3758855f1996b678b621817190']),
  qwen('4b',
    [2497888288, '3a859c4dca6883593e389a08987f04762f2a374d475cabc1538360473a72b1da'],
    [839325760, '70ac570fd36b65a64fbb99883c34d5196368c1cf8f63d8402802a34a0ed2b363']),
  qwen('8b',
    [5028391520, 'a0c1f7c1356ebc4135b6d12f726c18487669f1a7099156323d0f7b4ca91aca99'],
    [1162568672, '85aa79666ee786bcc4fe69ac343db5ad468b71ad6272c12bfd8dfb29a8bdf18a']),
  whisper('tiny', 'Tiny', 77691713, 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21'),
  whisper('base-q5_1', 'Base Q5', 59707625, '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898'),
  whisper('base', 'Base', 147951465, '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe'),
  whisper('small-q5_1', 'Small Q5', 190085487, 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb'),
  whisper('small', 'Small', 487601967, '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b'),
  whisper('medium', 'Medium', 1533763059, '6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208'),
  whisper('large-v3-turbo-q5_0', 'Large v3 Turbo Q5', 574041195, '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2'),
  whisper('large-v3-turbo', 'Large v3 Turbo', 1624555275, '1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69'),
  whisper('large-v3', 'Large v3', 3095033483, '64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2'),
]
