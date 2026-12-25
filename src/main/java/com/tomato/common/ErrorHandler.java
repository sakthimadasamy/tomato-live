package com.tomato.common;

import jakarta.servlet.http.HttpServletRequest;
import java.time.LocalDateTime;
import java.util.Map;
import org.springframework.http.*;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestControllerAdvice
public class ErrorHandler {
    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Object> status(ResponseStatusException e, HttpServletRequest r) {
        return body(HttpStatus.valueOf(e.getStatusCode().value()), e.getReason(), r);
    }

    @ExceptionHandler({MethodArgumentNotValidException.class, HttpMessageNotReadableException.class})
    ResponseEntity<Object> invalid(Exception e, HttpServletRequest r) {
        return body(HttpStatus.BAD_REQUEST, "Invalid request body", r);
    }

    private ResponseEntity<Object> body(HttpStatus s, String message, HttpServletRequest r) {
        return ResponseEntity.status(s).body(Map.of("timestamp", LocalDateTime.now().toString(),
            "status", s.value(), "error", s.name(), "message", message, "path", r.getRequestURI()));
    }
}
