//! Table-driven VT500/UTF-8 streaming byte parser.

pub const MAX_PARAMS: usize = 16;
pub const MAX_INTERMEDIATES: usize = 2;
pub const MAX_OSC: usize = 512;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    None,
    Print,
    Execute,
    CsiDispatch,
    EscDispatch,
    OscDispatch,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Ground,
    Utf8,
    Escape,
    EscapeIntermediate,
    CsiParam,
    CsiIntermediate,
    CsiIgnore,
    OscString,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Utf8LeadRule {
    min: u8,
    max: u8,
    expected_len: u8,
    mask: u8,
}

// @table:protocols object=Parser module=parser
const UTF8_LEAD_TABLE: &[Utf8LeadRule] = &[
    Utf8LeadRule {
        min: 0xC0,
        max: 0xDF,
        expected_len: 2,
        mask: 0x1F,
    },
    Utf8LeadRule {
        min: 0xE0,
        max: 0xEF,
        expected_len: 3,
        mask: 0x0F,
    },
    Utf8LeadRule {
        min: 0xF0,
        max: 0xF7,
        expected_len: 4,
        mask: 0x07,
    },
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ByteClass {
    C0,
    SpaceToSlash, // 0x20..=0x2F
    Digit,        // '0'..='9'
    Semicolon,    // ';'
    CsiPrivate,   // '?' | '>' | '!'
    EscFinalLow,  // 0x30..=0x3F (excluding Digit/Semicolon/CsiPrivate handled specifically)
    AlphaFinal,   // 0x40..=0x7E
    Del,          // 0x7F
    High,         // 0x80..=0xFF
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum EscOp {
    EnterCsi,
    EnterOsc,
    CollectIntermediate,
    DispatchEsc,
    ExecuteC0,
    ToGround,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct EscapeRule {
    min: u8,
    max: u8,
    op: EscOp,
}

// @table:transitions object=Parser module=parser
const ESCAPE_TABLE: &[EscapeRule] = &[
    EscapeRule {
        min: 0x00,
        max: 0x1F,
        op: EscOp::ExecuteC0,
    },
    EscapeRule {
        min: 0x20,
        max: 0x2F,
        op: EscOp::CollectIntermediate,
    },
    EscapeRule {
        min: b'[',
        max: b'[',
        op: EscOp::EnterCsi,
    },
    EscapeRule {
        min: b']',
        max: b']',
        op: EscOp::EnterOsc,
    },
    EscapeRule {
        min: 0x30,
        max: 0x7E,
        op: EscOp::DispatchEsc,
    },
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CsiOp {
    Digit,
    Semicolon,
    PrivatePrefix,
    CollectIntermediate,
    DispatchCsi,
    ExecuteC0,
    Ignore,
}

// @table:transitions object=Parser module=parser
const CSI_PARAM_TABLE: &[(ByteClass, CsiOp)] = &[
    (ByteClass::C0, CsiOp::ExecuteC0),
    (ByteClass::Digit, CsiOp::Digit),
    (ByteClass::Semicolon, CsiOp::Semicolon),
    (ByteClass::CsiPrivate, CsiOp::PrivatePrefix),
    (ByteClass::SpaceToSlash, CsiOp::CollectIntermediate),
    (ByteClass::AlphaFinal, CsiOp::DispatchCsi),
    (ByteClass::EscFinalLow, CsiOp::Ignore),
    (ByteClass::Del, CsiOp::Ignore),
    (ByteClass::High, CsiOp::Ignore),
];

fn classify_byte(byte: u8) -> ByteClass {
    match byte {
        0x00..=0x1F => ByteClass::C0,
        b'?' | b'>' | b'!' => ByteClass::CsiPrivate,
        0x20..=0x2F => ByteClass::SpaceToSlash,
        b'0'..=b'9' => ByteClass::Digit,
        b';' => ByteClass::Semicolon,
        0x40..=0x7E => ByteClass::AlphaFinal,
        0x7F => ByteClass::Del,
        0x80..=0xFF => ByteClass::High,
        _ => ByteClass::EscFinalLow,
    }
}

#[derive(Clone)]
pub struct Parser {
    pub state: State,

    // Data associated with the last action
    pub print_char: u32,
    pub execute_byte: u8,

    // CSI / ESC collected data
    pub params: [u16; MAX_PARAMS],
    pub param_count: u8,
    pub params_full: bool,
    pub intermediates: [u8; MAX_INTERMEDIATES],
    pub intermediate_count: u8,
    pub csi_private: u8,

    // OSC collected data
    pub osc_data: [u8; MAX_OSC],
    pub osc_len: u16,

    // UTF-8 decoder
    utf8_buf: [u8; 4],
    utf8_remaining: u8,
    utf8_expected: u8,
}

impl Default for Parser {
    fn default() -> Self {
        Self::new()
    }
}

impl Parser {
    pub const fn new() -> Self {
        Self {
            state: State::Ground,
            print_char: 0,
            execute_byte: 0,
            params: [0; MAX_PARAMS],
            param_count: 0,
            params_full: false,
            intermediates: [0; MAX_INTERMEDIATES],
            intermediate_count: 0,
            csi_private: 0,
            osc_data: [0; MAX_OSC],
            osc_len: 0,
            utf8_buf: [0; 4],
            utf8_remaining: 0,
            utf8_expected: 0,
        }
    }

    pub fn reset(&mut self) {
        *self = Self::new();
    }

    pub fn feed(&mut self, byte: u8) -> Action {
        // ESC always starts a new sequence (except in OSC where ST = ESC \ terminates).
        if byte == 0x1B {
            if self.state == State::OscString {
                self.state = State::Escape;
                return Action::OscDispatch;
            }
            self.enter_escape();
            return Action::None;
        }

        // CAN (0x18) and SUB (0x1A) cancel any sequence.
        if byte == 0x18 || byte == 0x1A {
            self.state = State::Ground;
            return Action::None;
        }

        match self.state {
            State::Ground => self.handle_ground(byte),
            State::Utf8 => self.handle_utf8(byte),
            State::Escape => self.handle_escape(byte),
            State::EscapeIntermediate => self.handle_escape_intermediate(byte),
            State::CsiParam => self.handle_csi_param(byte),
            State::CsiIntermediate => self.handle_csi_intermediate(byte),
            State::CsiIgnore => self.handle_csi_ignore(byte),
            State::OscString => self.handle_osc_string(byte),
        }
    }

    fn enter_escape(&mut self) {
        self.state = State::Escape;
        self.intermediate_count = 0;
        self.csi_private = 0;
    }

    fn enter_csi(&mut self) {
        self.state = State::CsiParam;
        self.param_count = 0;
        self.params_full = false;
        self.intermediate_count = 0;
        self.csi_private = 0;
        self.params = [0; MAX_PARAMS];
    }

    fn handle_ground(&mut self, byte: u8) -> Action {
        if byte < 0x20 {
            self.execute_byte = byte;
            return Action::Execute;
        }
        if byte < 0x7F {
            self.print_char = byte as u32;
            return Action::Print;
        }
        if byte == 0x7F {
            self.execute_byte = 0x7F;
            return Action::Execute;
        }

        for rule in UTF8_LEAD_TABLE {
            if byte >= rule.min && byte <= rule.max {
                self.utf8_buf[0] = byte;
                self.utf8_expected = rule.expected_len;
                self.utf8_remaining = rule.expected_len - 1;
                self.state = State::Utf8;
                return Action::None;
            }
        }

        Action::None
    }

    fn handle_utf8(&mut self, byte: u8) -> Action {
        if (0x80..=0xBF).contains(&byte) {
            let idx = (self.utf8_expected - self.utf8_remaining) as usize;
            self.utf8_buf[idx] = byte;
            self.utf8_remaining -= 1;
            if self.utf8_remaining == 0 {
                self.print_char = decode_utf8(&self.utf8_buf[..self.utf8_expected as usize]);
                self.state = State::Ground;
                return Action::Print;
            }
            return Action::None;
        }
        // Invalid continuation: return to ground and reprocess this byte.
        self.state = State::Ground;
        self.handle_ground(byte)
    }

    fn lookup_escape_op(byte: u8) -> EscOp {
        // Check exact matches ('[', ']') before the wider 0x30..=0x7E range.
        for rule in ESCAPE_TABLE {
            if byte >= rule.min && byte <= rule.max {
                return rule.op;
            }
        }
        EscOp::ToGround
    }

    fn handle_escape(&mut self, byte: u8) -> Action {
        match Self::lookup_escape_op(byte) {
            EscOp::EnterCsi => {
                self.enter_csi();
                Action::None
            }
            EscOp::EnterOsc => {
                self.state = State::OscString;
                self.osc_len = 0;
                Action::None
            }
            EscOp::CollectIntermediate => {
                self.collect_intermediate(byte);
                self.state = State::EscapeIntermediate;
                Action::None
            }
            EscOp::DispatchEsc => {
                self.execute_byte = byte;
                self.state = State::Ground;
                Action::EscDispatch
            }
            EscOp::ExecuteC0 => {
                self.execute_byte = byte;
                Action::Execute
            }
            EscOp::ToGround => {
                self.state = State::Ground;
                Action::None
            }
        }
    }

    fn handle_escape_intermediate(&mut self, byte: u8) -> Action {
        if (0x20..=0x2F).contains(&byte) {
            self.collect_intermediate(byte);
            return Action::None;
        }
        if (0x30..=0x7E).contains(&byte) {
            self.execute_byte = byte;
            self.state = State::Ground;
            return Action::EscDispatch;
        }
        if byte < 0x20 {
            self.execute_byte = byte;
            return Action::Execute;
        }
        self.state = State::Ground;
        Action::None
    }

    fn lookup_csi_param_op(byte: u8) -> CsiOp {
        let class = classify_byte(byte);
        for &(c, op) in CSI_PARAM_TABLE {
            if c == class {
                return op;
            }
        }
        CsiOp::Ignore
    }

    fn handle_csi_param(&mut self, byte: u8) -> Action {
        match Self::lookup_csi_param_op(byte) {
            CsiOp::Digit => {
                if !self.params_full {
                    let idx = if self.param_count == 0 {
                        self.param_count = 1;
                        0
                    } else {
                        (self.param_count - 1) as usize
                    };
                    let digit = (byte - b'0') as u16;
                    self.params[idx] = self.params[idx].saturating_mul(10).saturating_add(digit);
                }
                Action::None
            }
            CsiOp::Semicolon => {
                if (self.param_count as usize) < MAX_PARAMS {
                    if self.param_count == 0 {
                        self.param_count = 1;
                    }
                    self.param_count += 1;
                    if (self.param_count as usize) > MAX_PARAMS {
                        self.param_count = MAX_PARAMS as u8;
                        self.params_full = true;
                    }
                }
                Action::None
            }
            CsiOp::PrivatePrefix => {
                self.csi_private = byte;
                Action::None
            }
            CsiOp::CollectIntermediate => {
                self.collect_intermediate(byte);
                self.state = State::CsiIntermediate;
                Action::None
            }
            CsiOp::DispatchCsi => {
                self.execute_byte = byte;
                self.state = State::Ground;
                Action::CsiDispatch
            }
            CsiOp::ExecuteC0 => {
                self.execute_byte = byte;
                Action::Execute
            }
            CsiOp::Ignore => {
                self.state = State::CsiIgnore;
                Action::None
            }
        }
    }

    fn handle_csi_intermediate(&mut self, byte: u8) -> Action {
        if (0x20..=0x2F).contains(&byte) {
            self.collect_intermediate(byte);
            return Action::None;
        }
        if (0x40..=0x7E).contains(&byte) {
            self.execute_byte = byte;
            self.state = State::Ground;
            return Action::CsiDispatch;
        }
        if byte < 0x20 {
            self.execute_byte = byte;
            return Action::Execute;
        }
        self.state = State::CsiIgnore;
        Action::None
    }

    fn handle_csi_ignore(&mut self, byte: u8) -> Action {
        if (0x40..=0x7E).contains(&byte) {
            self.state = State::Ground;
        }
        Action::None
    }

    fn handle_osc_string(&mut self, byte: u8) -> Action {
        if byte == 0x07 {
            self.state = State::Ground;
            return Action::OscDispatch;
        }
        if (0x20..=0x7E).contains(&byte) && (self.osc_len as usize) < MAX_OSC {
            self.osc_data[self.osc_len as usize] = byte;
            self.osc_len += 1;
        }
        Action::None
    }

    fn collect_intermediate(&mut self, byte: u8) {
        if (self.intermediate_count as usize) < MAX_INTERMEDIATES {
            self.intermediates[self.intermediate_count as usize] = byte;
            self.intermediate_count += 1;
        }
    }

    pub fn get_param(&self, idx: usize, default: u16) -> u16 {
        if idx >= self.param_count as usize {
            return default;
        }
        let val = self.params[idx];
        if val == 0 {
            default
        } else {
            val
        }
    }
}

fn decode_utf8(bytes: &[u8]) -> u32 {
    if bytes.is_empty() {
        return 0xFFFD;
    }
    let lead_mask = UTF8_LEAD_TABLE
        .iter()
        .find(|r| r.expected_len as usize == bytes.len())
        .map(|r| r.mask);
    let Some(mask) = lead_mask else {
        return 0xFFFD;
    };
    let mut cp = (bytes[0] & mask) as u32;
    for &b in &bytes[1..] {
        cp = (cp << 6) | (b & 0x3F) as u32;
    }
    if cp > 0x10_FFFF || (0xD800..=0xDFFF).contains(&cp) {
        0xFFFD
    } else {
        cp
    }
}
