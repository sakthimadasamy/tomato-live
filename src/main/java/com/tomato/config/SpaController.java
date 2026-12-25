package com.tomato.config;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

@Controller
public class SpaController {
    @GetMapping({"/", "/login", "/register", "/customer", "/customer/**",
        "/restaurant", "/restaurant/**", "/rider", "/rider/**", "/admin", "/admin/**"})
    public String index() {
        return "forward:/index.html";
    }
}
